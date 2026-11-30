"""Fixed-client mixed HTTP/WS/SSE benchmark; record durable chat ACK separately."""
import argparse
import json
from pathlib import Path
import socket
import threading
import time
from phase15_business_benchmark import BusinessBenchmark, SseClient, ResourceSampler, percentile
from measurement_context import snapshot as context_snapshot, describe as describe_context

p=argparse.ArgumentParser(description=__doc__)
p.add_argument('--port',type=int,default=18094)
p.add_argument('--server-pid',type=int,required=True)
p.add_argument('--operations',type=int,default=1200)
p.add_argument('--workers',type=int,default=4)
p.add_argument('--warmup-operations',type=int,default=0,help='Fixed mixed warmup excluded from measured samples; 0 or a multiple of workers*10, no larger than operations')
p.add_argument('--capture-acks',action='store_true',help='Include synthetic message IDs and RTTs for trace correlation')
p.add_argument('--verify-delivery',action='store_true',help='Count unique measured WebSocket deliveries and check for late duplicates')
p.add_argument('--output',type=Path,required=True)
p.add_argument('--metrics-token-file',type=Path,help='Existing ops Bearer token file for the loopback /metrics request')
p.add_argument('--observe-database',choices=('function3_phase11_test','function3_baseline_test'))
args=p.parse_args();args.host='127.0.0.1';args.timeout=20
if not 1 <= args.workers <= 64 or args.operations < 10:
    p.error('requires 1–64 workers and at least 10 operations')
if not 0 <= args.warmup_operations <= args.operations or args.warmup_operations % (args.workers * 10):
    p.error('warmup operations must be 0 or a multiple of 10 per worker, no larger than measured operations')
if args.operations % (args.workers * 10):
    p.error('measured operations must be a multiple of 10 per worker for identical client schedules')
b=BusinessBenchmark(args);pairs=[b.create_pair('f3mix'+str(i)) for i in range(args.workers)]
channels=b._message_channels(pairs);streams=[SseClient(pair.receiver.api) for pair in pairs]
stop=threading.Event();threads=[]
stream_failures=[];stream_lock=threading.Lock()
def drain(stream):
    while not stop.is_set():
        try:stream.read_event()
        except socket.timeout:continue
        except Exception as error:
            if not stop.is_set():
                with stream_lock:stream_failures.append(type(error).__name__)
            return

def stream_health():
    with stream_lock:
        return {'expected':args.workers,'alive':sum(t.is_alive() for t in threads),
                'failures':len(stream_failures),'failureTypes':list(stream_failures)}

def require_streams():
    state=stream_health()
    assert state['failures']==0 and state['alive']==args.workers,'resident SSE drain failed; workload was not preserved'
for stream in streams:
    stream.connect();stream.socket.settimeout(.5)
    t=threading.Thread(target=drain,args=(stream,),daemon=True);t.start();threads.append(t)
# PushConsumer 组在旧实例退出后可能仍有重平衡窗口。用真实业务回环确认订阅就绪，
# 单独记录启动时间；不把旧实例的分配窗口混进稳定运行时的延迟样本。
ready=time.monotonic()
for i,(sender,receiver) in enumerate(channels):
    key=f'f3ready-{b.suffix}-{i}';sender.socket.settimeout(90);receiver.socket.settimeout(90)
    sender.send_json({'v':1,'type':'chat.send','id':key,'conversationId':pairs[i].conversation,'content':'订阅就绪探针'})
    sender.wait('chat.accepted',key);receiver.wait('chat.message',client_message_id=key)
    sender.socket.settimeout(args.timeout);receiver.socket.settimeout(args.timeout)
ready_seconds=time.monotonic()-ready
observer=None
accepted=[];captured=[];lock=threading.Lock();sampler=ResourceSampler(args.server_pid)
phases={};measurement_phase='warmup'
delivery_ids = [set() for _ in channels]
delivery_duplicates = [0] * len(channels)
delivery_prefix = f'f3mixed-{b.suffix}-measured-'

def observe_delivery(worker, message):
    key = message.get('clientMessageId')
    if message.get('type') == 'chat.message' and isinstance(key, str) and key.startswith(delivery_prefix):
        if key in delivery_ids[worker]:
            delivery_duplicates[worker] += 1
        delivery_ids[worker].add(key)

def wait_delivery(worker, receiver, key):
    if not args.verify_delivery:
        receiver.wait('chat.message', client_message_id=key)
        return
    for _ in range(100):
        message = receiver.read_json()
        observe_delivery(worker, message)
        if message.get('type') == 'chat.message' and message.get('clientMessageId') == key:
            return
    raise AssertionError('missing chat.message for this synthetic ACK')

def inspect_delivery_tail():
    # A bounded window catches repeats after the last expected message.
    deadline = time.monotonic() + .15
    while time.monotonic() < deadline:
        for worker, (_, receiver) in enumerate(channels):
            receiver.socket.settimeout(.01)
            try:
                observe_delivery(worker, receiver.read_json())
            except socket.timeout:
                continue

def new_counts():
    return [{'client':i,'attempted':{'http.conversations':0,'http.history':0,'chat':0},
             'completed':{'http.conversations':0,'http.history':0,'chat':0}} for i in range(args.workers)]
client_counts=new_counts()
def perform(worker,index):
    pair=pairs[worker];choice=index%10 # 每个客户端拥有相同的本地操作序列。
    if choice<5:
        phases[worker]='http.conversations';status,data=pair.sender.api.request('GET','/api/conversations');assert status==200 and isinstance(data,list)
    elif choice<7:
        phases[worker]='http.history';status,data=pair.sender.api.request('GET',f'/api/conversations/{pair.conversation}/messages?after=0&limit=20');assert status==200 and isinstance(data,list)
    else:
        sender,receiver=channels[worker];key=f'f3mixed-{b.suffix}-{measurement_phase}-{worker}-{index}'
        sent_ns = time.monotonic_ns()
        sender.send_json({'v':1,'type':'chat.send','id':key,'conversationId':pair.conversation,'content':'同配置混合负载：持久化 ACK 与在线送达分开计量'})
        phases[worker]='websocket.accepted:'+key;reply=sender.wait('chat.accepted',key);assert reply.get('status')=='inserted',reply
        ack_ns = time.monotonic_ns()
        elapsed = (ack_ns - sent_ns) / 1_000_000
        with lock:
            accepted.append(elapsed)
            if args.capture_acks:
                captured.append({'messageId':str(reply['id']), 'rttMs':elapsed,
                                 'sentMonoNs':sent_ns, 'ackMonoNs':ack_ns})
        phases[worker]='websocket.delivery:'+key;wait_delivery(worker,receiver,key)
def operation(worker,index):
    kind='http.conversations' if index%10<5 else 'http.history' if index%10<7 else 'chat'
    client_counts[worker]['attempted'][kind]+=1
    try:
        perform(worker,index)
        client_counts[worker]['completed'][kind]+=1
    except Exception as error:raise AssertionError(f'worker={worker} index={index} stage={phases.get(worker)}: {error}') from error
try:
    require_streams()
    warmup=None
    if args.warmup_operations:
        warmup=b.run_parallel('mixed-warmup-excluded',args.workers,args.warmup_operations,operation,fixed_clients=True)
        assert warmup.error_count==0,'mixed warmup errors; measured workload was not started'
    # run_parallel joins every worker before returning: no warmup task can leak into measurement.
    measurement_phase='measured';accepted.clear();captured.clear();client_counts=new_counts()
    require_streams()
    if args.observe_database:
        from phase41_database_observer import DatabaseObserver
        observer=DatabaseObserver(args.observe_database)
    metrics_before=b.application_metrics()
    sampler.start()
    context_before=context_snapshot()
    started_ns = time.monotonic_ns()
    metric=b.run_parallel('mixed-http-ws-sse',args.workers,args.operations,operation,fixed_clients=True)
    finished_ns = time.monotonic_ns()
    context=describe_context(context_before,context_snapshot())
    metrics_after = b.application_metrics()
    if args.verify_delivery:
        inspect_delivery_tail()
    cycles=args.operations//args.workers//10
    expected={'http.conversations':5*cycles,'http.history':2*cycles,'chat':3*cycles}
    schedule_verified=all(row['attempted']==expected and row['completed']==expected for row in client_counts)
    report={'subscriptionReadySeconds':round(ready_seconds,3),'configuration':{'workers':args.workers,'operations':args.operations,'warmupOperations':args.warmup_operations,'httpListPercent':50,'historyPercent':20,'chatPercent':30,'residentSse':args.workers,'clientSchedule':'fixed-per-client-v1'},
            'mixed':metric.summary(),'durableChatAckMs':{f'p{int(q*100)}':round(percentile(accepted,q),3) for q in (.5,.95,.99)},
            'clientSchedule':{'version':'fixed-per-client-v1','operationsPerClient':args.operations//args.workers,'verified':schedule_verified,'clients':client_counts},
            'residentStreams':stream_health(),
            'warmup':{'operations':args.warmup_operations,'includedInMeasuredSamples':False,'clientSchedule':'equal fixed operations per client','metric':{'operations':args.warmup_operations,'errors':warmup.error_count} if warmup is not None else None},
            'measurementContext':context,'durableChatAckSamples':len(accepted),'resources':sampler.stop(),'applicationMetrics':{'before':metrics_before,'after':metrics_after}}
    if args.verify_delivery:
        report['deliveryEvidence'] = {'expected': expected['chat'] * args.workers,
                                      'received': sum(map(len, delivery_ids)),
                                      'duplicates': sum(delivery_duplicates)}
        report['durableChatAckRawMs'] = accepted
    if args.capture_acks:
        report['ackSamples'] = captured
        report['workloadMonotonicNs'] = {'start': started_ns, 'end': finished_ns}
    if observer:report['databaseObservation']=observer.stop();observer=None
    args.output.parent.mkdir(parents=True,exist_ok=True);args.output.write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print(json.dumps({k:v for k,v in report.items() if k not in {'ackSamples', 'durableChatAckRawMs'}},ensure_ascii=False))
    assert metric.error_count==0,'mixed workload errors'
    assert schedule_verified,'mixed client schedule was not preserved'
    require_streams()
finally:
    sampler.stop()
    if observer:observer.stop()
    stop.set()
    for stream in streams:stream.close()
    for thread in threads:thread.join(timeout=1)
    for sender,receiver in channels:sender.close();receiver.close()
    for user in b.users:user.api.close()
