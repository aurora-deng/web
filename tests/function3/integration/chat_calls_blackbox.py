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
    consent_route = f"/api/conversations/{room['id']}/call-consent"
    initial = api(caller, "GET", consent_route, None, 200)
    assert initial == {"own":{"audio":False,"video":False}, "mutual":{"audio":False,"video":False}}
    api(outsider, "PATCH", consent_route, {"audio":"true","video":"true"}, 403)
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
        signal(outsider_socket, outsider_tab, call, "invite", "audio")
        recv(outsider_in, "chat.call.error", "forbidden", call)
        signal(a, caller_tab, call, "invite", "audio")
        recv(a_in, "chat.call.error", "call-consent-own", call)
        api(caller, "PATCH", consent_route, {"audio":"true","video":"true"}, 200)
        signal(a, caller_tab, call, "invite", "audio")
        recv(a_in, "chat.call.error", "call-consent-peer", call)
        api(callee, "PATCH", consent_route, {"audio":"true","video":"false"}, 200)
        signal(a, caller_tab, call, "invite", "video")
        recv(a_in, "chat.call.error", "call-consent-peer", call)
        signal(a, caller_tab, call, "invite", "audio")
        for reader in (b_in, other_in):
            invite = recv(reader, "chat.call.event", "invite", call)
            assert int(invite["from"]) == caller.user_id and invite["content"] == "audio"
        signal(b, callee_tab, call, "accept")
        recv(a_in, "chat.call.event", "accept", call)
        for reader in (b_in, other_in):
            assert recv(reader, "chat.call.event", "accepted-here", call)["replyTo"] == callee_tab
        signal(other, other_tab, call, "accept")
        recv(other_in, "chat.call.error", "forbidden", call)
        offer = "v=0\r\ns=synthetic-offer\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n"
        answer = "v=0\r\ns=synthetic-answer\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n"
        signal(a, caller_tab, call, "offer", offer + "m=video 9 UDP/TLS/RTP/SAVPF 96\r\n")
        recv(a_in, "chat.call.error", "call-media", call)
        signal(a, caller_tab, call, "offer", offer)
        assert recv(b_in, "chat.call.event", "offer", call)["content"] == offer
        signal(b, callee_tab, call, "answer", answer)
        assert recv(a_in, "chat.call.event", "answer", call)["content"] == answer
        api(callee, "PATCH", consent_route, {"audio":"false","video":"true"}, 200)
        signal(b, callee_tab, call, "keepalive")
        recv(a_in, "chat.call.event", "end", call)
        recv(b_in, "chat.call.event", "end", call)
        recv(b_in, "chat.call.error", "call-consent-revoked", call)
        a.close()
        a, a_in = connect(caller)
        call = str(uuid4())
        signal(a, caller_tab, call, "invite", "video")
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
                        "default denied", "per-member audio/video opt-in", "single tab acceptance",
                        "voice-only SDP", "end after revoke", "reconnect and decline"]}
    (args.output/"report.json").write_text(json.dumps(result, indent=2)+"\n")
    print(json.dumps(result))


if __name__ == "__main__":
    main()
