"""测试数据库路由保护：先确定允许范围，再生成迁移、重置及服务共用的连接。"""

BASELINE_DATABASE = "function3_baseline_test"
CURRENT_DATABASE = "function3_phase11_test"
TEST_DATABASES = (BASELINE_DATABASE, CURRENT_DATABASE)


def resolve_database_plan(*, calibration=False, postgres_tuning=False,
                          diagnostic=False, trace_acks=False, allowed_databases=None):
    """ACK 阶段诊断必须显式只允许基准测试库；普通旧模式保持兼容。"""
    if trace_acks and not diagnostic:
        raise ValueError("ACK 阶段跟踪必须使用诊断模式")
    allowed = tuple(TEST_DATABASES if allowed_databases is None else allowed_databases)
    if (not allowed or len(set(allowed)) != len(allowed)
            or any(name not in TEST_DATABASES for name in allowed)):
        raise ValueError("允许的测试数据库必须来自固定白名单且不能重复")
    if trace_acks and (allowed_databases is None or allowed != (BASELINE_DATABASE,)):
        raise ValueError("ACK 阶段诊断必须显式指定 --allowed-database function3_baseline_test，且不能增加其他库")
    variants = {"baseline": BASELINE_DATABASE,
                "current": BASELINE_DATABASE if calibration or postgres_tuning or trace_acks else CURRENT_DATABASE}
    if not set(variants.values()).issubset(allowed):
        raise ValueError("实际测试目标超出本次显式允许的数据库范围；尚未连接或写入数据库")
    return {"allowedDatabases": list(allowed), "variants": variants,
            "ackTracing": bool(trace_acks)}


def checked_connection(plan, variant):
    """每次使用前复核实际目标；不根据 variant 隐式回退到另一个库。"""
    if variant not in ("baseline", "current"):
        raise ValueError("未知测试变体")
    database = plan["variants"][variant]
    if database not in TEST_DATABASES or database not in plan["allowedDatabases"]:
        raise ValueError("实际测试目标不在允许范围内")
    if plan["ackTracing"] and (database != BASELINE_DATABASE
                               or plan["allowedDatabases"] != [BASELINE_DATABASE]):
        raise ValueError("ACK 阶段诊断禁止切换到其他数据库")
    connection = ("host=/home/pikachu/phase11-data/function3/pg/run port=55434 "
                  f"user=function3_test_admin dbname={database}")
    return database, connection
