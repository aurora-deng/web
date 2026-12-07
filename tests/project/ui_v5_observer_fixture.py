"""Disposable Observer HTTP server with synthetic sources and no credentials."""
import argparse
import importlib.util
import json
import sys
from pathlib import Path

ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT))
from tools.observability.observer.http.server import ObserverServer
from tools.observability.observer.storage.store import Store

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('directory',type=Path);args=parser.parse_args()
    args.directory.mkdir(parents=True,exist_ok=True)
    spec=importlib.util.spec_from_file_location('observer_synthetic_sources',ROOT/'tests/project/test_observability.py')
    fixture=importlib.util.module_from_spec(spec);spec.loader.exec_module(fixture)
    server=ObserverServer(('127.0.0.1',0),Store(args.directory/'observer.sqlite'),fixture.ExternalFixture(),[],preview=True)
    print(json.dumps({'port':server.server_address[1]}),flush=True)
    try:server.serve_forever()
    finally:server.server_close()
