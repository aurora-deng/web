"""Read a single file from a fixed directory registered by the Companion operator."""
from ctypes import WinDLL, WinError, create_unicode_buffer, get_last_error, wintypes
from itertools import islice
import msvcrt
import os
from pathlib import Path
import re
import stat


SUPPORTED = {'.txt', '.md', '.docx', '.xlsx'}
MAX_BYTES = 8 * 1024 * 1024
MAX_SCAN = 512
MAX_FILES = 80
RESTRICTED = {'windows', 'program files', 'program files (x86)', 'windowsapps',
              'programdata', 'appdata', 'credentials', 'secrets', 'system volume information', '$recycle.bin'}
PRIVATE_NAME = re.compile(r'(?:^|[ ._-])(?:passwords?|credentials?|secrets?|tokens?|cookies?|id_rsa|id_ed25519)(?:[ ._-]|$)', re.I)
UNSAFE_ATTRIBUTES = (stat.FILE_ATTRIBUTE_REPARSE_POINT | stat.FILE_ATTRIBUTE_HIDDEN | stat.FILE_ATTRIBUTE_SYSTEM)


kernel32 = WinDLL('kernel32', use_last_error=True)
drive_type = kernel32.GetDriveTypeW
drive_type.argtypes = [wintypes.LPCWSTR]
drive_type.restype = wintypes.UINT
final_path = kernel32.GetFinalPathNameByHandleW
final_path.argtypes = [wintypes.HANDLE, wintypes.LPWSTR, wintypes.DWORD, wintypes.DWORD]
final_path.restype = wintypes.DWORD


def directory(value):
    root = Path(value)
    if not root.is_absolute() or not re.fullmatch(r'[A-Za-z]:', root.drive) or len(root.parts) < 2:
        raise ValueError('资料库必须是已登记的本机子目录。')
    if drive_type(root.anchor) != 3:
        raise ValueError('资料库必须在本机固定磁盘。')
    if any(part in {'.', '..'} or part.startswith('.') or part.casefold() in RESTRICTED for part in root.parts[1:]):
        raise ValueError('不能使用系统目录、隐藏目录或路径重定向。')
    for parent in (*reversed(root.parents), root):
        state = parent.lstat()
        if not stat.S_ISDIR(state.st_mode) or (parent != Path(root.anchor) and state.st_file_attributes & UNSAFE_ATTRIBUTES):
            raise ValueError('资料库目录含隐藏、系统或重解析路径。')
    return root.resolve(strict=True)


def file_name(value):
    if (not isinstance(value, str) or not 1 <= len(value) <= 180 or value.startswith('.') or
            re.search(r'[<>:"/\\|?*\x00-\x1f]', value) or value.endswith((' ', '.')) or
            PRIVATE_NAME.search(value) or Path(value).suffix.lower() not in SUPPORTED):
        raise ValueError('请选择资料库里列出的 TXT、Markdown、DOCX 或 XLSX 文件名。')
    return value


def allowed_stat(state):
    return (stat.S_ISREG(state.st_mode) and not state.st_file_attributes & UNSAFE_ATTRIBUTES
            and state.st_nlink == 1 and 0 <= state.st_size <= MAX_BYTES)


def available_files(root):
    files = []
    with os.scandir(root) as items:
        for item in islice(items, MAX_SCAN + 1):
            if len(files) >= MAX_FILES:
                break
            try:
                name = file_name(item.name)
                # Windows DirEntry.stat caches st_nlink as zero. Query the path
                # without following reparse points so the single-link guard
                # still rejects hard links instead of hiding every document.
                state = os.stat(item.path, follow_symlinks=False)
            except (OSError, ValueError):
                continue
            if allowed_stat(state):
                files.append({'name': name, 'size': state.st_size})
    return sorted(files, key=lambda item: item['name'].casefold())


def read_document(root, name):
    path = root / file_name(name)
    if not allowed_stat(path.lstat()):
        raise ValueError('该文件不符合资料库读取范围。')
    with path.open('rb') as stream:
        handle = msvcrt.get_osfhandle(stream.fileno())
        position = create_unicode_buffer(32768)
        length = final_path(handle, position, len(position), 0)
        if not length:
            raise WinError(get_last_error())
        if length >= len(position) or not position.value.startswith('\\\\?\\'):
            raise ValueError('无法验证资料文件的实际路径。')
        actual = position.value[4:]
        opened = os.fstat(stream.fileno())
        if os.path.normcase(actual) != os.path.normcase(str(path)) or not allowed_stat(opened):
            raise ValueError('资料文件已变化或离开已批准目录。')
        data = stream.read(MAX_BYTES + 1)
        after = os.fstat(stream.fileno())
        if (len(data) > MAX_BYTES or len(data) != opened.st_size or
                (after.st_mtime_ns, after.st_size) != (opened.st_mtime_ns, opened.st_size)):
            raise ValueError('资料文件读取期间发生变化。')
        return data
