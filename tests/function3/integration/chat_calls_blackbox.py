"""Verify call frames through the Linux listener and a disposable PostgreSQL instance."""
import argparse
from contextlib import ExitStack
import json
import os
from pathlib import Path
import secrets
import sys
import time
from uuid import uuid4


def api(client, method, route, payload, expected):
    status, value = client.request(method, route, payload)
    if status != expected:
        raise AssertionError((method, route, status, expected))
    return value


def recv(reader, kind, status, call):
    deadline = time.monotonic() + 6
    while time.monotonic() < deadline:
        entry = reader.read_json()
        if entry.get("type") == kind and entry.get("id") == call:
            assert entry.get("status") == status, (kind, status, entry.get("status"))
            return entry
    raise AssertionError((kind, status))


def check_calls(module, port):
    caller, callee, outsider = (module.BrowserClient("127.0.0.1", port) for _ in range(3))
    for participant in (caller, callee, outsider):
        participant.register_and_login("callfixture_" + uuid4().hex[:12], secrets.token_urlsafe(24))
    request = api(caller, "POST", "/api/friend-requests", {"receiverId":str(callee.user_id)}, 201)
    api(callee, "POST", f"/api/friend-requests/{request['id']}", {"accept":"true"}, 200)
    room = api(caller, "POST", "/api/conversations", {"kind":"direct","peerId":str(callee.user_id)}, 201)
    caller_tab, callee_tab, other_tab, outsider_tab = (str(uuid4()) for _ in range(4))

    def signal(sock, tab, call, action, content=""):
        frame = {"type":"chat.call", "v":1, "id":tab, "replyTo":call,
                 "conversationId":int(room["id"]), "status":action, "content":content}
        sock.sendall(module.masked_frame(json.dumps(frame).encode()))

    with ExitStack() as cleanup:
        def connect(client):
            sock, reader = client.open_websocket()
            cleanup.callback(sock.close)
            return sock, reader

        a, a_in = connect(caller)
        b, b_in = connect(callee)
        other, other_in = connect(callee)
        outsider_socket, outsider_in = connect(outsider)
        call = str(uuid4())
        signal(outsider_socket, outsider_tab, call, "invite")
        recv(outsider_in, "chat.call.error", "forbidden", call)
        signal(a, caller_tab, call, "invite")
        for reader in (b_in, other_in):
            assert int(recv(reader, "chat.call.event", "invite", call)["from"]) == caller.user_id
        signal(b, callee_tab, call, "accept")
        recv(a_in, "chat.call.event", "accept", call)
        for reader in (b_in, other_in):
            assert recv(reader, "chat.call.event", "accepted-here", call)["replyTo"] == callee_tab
        signal(other, other_tab, call, "accept")
        recv(other_in, "chat.call.error", "forbidden", call)
        offer = "v=0\r\ns=synthetic-offer\r\n"
        answer = "v=0\r\ns=synthetic-answer\r\n"
        signal(a, caller_tab, call, "offer", offer)
        assert recv(b_in, "chat.call.event", "offer", call)["content"] == offer
        signal(b, callee_tab, call, "answer", answer)
        assert recv(a_in, "chat.call.event", "answer", call)["content"] == answer
        signal(b, callee_tab, call, "end")
        recv(a_in, "chat.call.event", "end", call)
        a.close()
        a, a_in = connect(caller)
        call = str(uuid4())
        signal(a, caller_tab, call, "invite")
        recv(b_in, "chat.call.event", "invite", call)
        signal(b, callee_tab, call, "decline")
        recv(a_in, "chat.call.event", "end", call)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--binary", type=Path, required=True)
    parser.add_argument("--postgres-prefix", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    sys.path.insert(0, str(args.source / "scripts/project"))
    from repro_runtime import browser_fixture, clean_environment, disposable_database, http_smoke, owned_server

    args.output.mkdir(mode=0o700, exist_ok=False)
    token = args.output / "fixture.key"
    fd = os.open(token, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    try:
        with os.fdopen(fd, "w") as key:
            key.write(secrets.token_hex(32))
        with disposable_database(args.postgres_prefix, args.source, args.output) as (conn, version):
            env = {**clean_environment(), "WEB_PHASE11_REQUIRED":"1", "WEB_FUNCTION3_ENABLE":"1",
                   "WEB_PHASE11_DATABASE":conn, "WEB_PHASE11_TOKEN_KEY_FILE":str(token),
                   "WEB_PHASE11_FILE_ROOT":str(args.output/"files"),
                   "WEB_FUNCTION3_MEDIA_ROOT":str(args.output/"media")}
            with owned_server(args.binary, args.source, env, args.output/"server.log") as port:
                smoke = http_smoke(args.source, port, True)
                assert version == smoke["requiredMigration"]
                check_calls(browser_fixture(args.source), port)
    finally:
        token.unlink()

    result = {"passed":True, "assetVersion":smoke["assetVersion"], "migration":version,
              "frontendCache":smoke["frontendCache"],
              "checks":["actual Linux HTTP registration and login", "two authorized accounts and outsider",
                        "single tab acceptance", "wire SDP round trip", "hangup", "reconnect and decline"]}
    (args.output/"report.json").write_text(json.dumps(result, indent=2)+"\n")
    print(json.dumps(result))


if __name__ == "__main__":
    main()
