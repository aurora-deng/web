"""Deterministic, local-only Yantu skills. An assistant cannot confirm a write."""
SKILLS = {
    'study.question_capture': {
        'ocr': ('question.extract', 'ocr'),
        'preview': ('question.archive_preview', 'import_preview'),
        'bank-preview': ('question.bank_import_preview', 'import_preview'),
        'confirm': ('question.confirm_import', 'import_confirm'),
    },
    'study.history_paper': {
        'defaults': ('question.paper_history', 'paper_defaults'),
        'preview': ('question.paper_preview', 'paper_preview'),
        'confirm': ('question.confirm_paper', 'paper_confirm'),
    },
}


def run_skill(service, body):
    if not isinstance(body, dict):
        raise ValueError('研途技能请求无效')
    skill, action = body.get('skill'), body.get('action')
    args = body.get('args', {})
    if not isinstance(skill, str) or not isinstance(action, str) or not isinstance(args, dict):
        raise ValueError('研途技能参数无效')
    tool = SKILLS.get(skill, {}).get(action)
    if tool is None:
        raise ValueError('未登记的研途技能操作')
    return getattr(service, tool[1])(args)
