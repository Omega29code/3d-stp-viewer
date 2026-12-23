from __future__ import annotations

import base64
import multiprocessing
import os
import socket
import sys
import threading
import time
import urllib.request
from pathlib import Path

# Guard stdout/stderr when packaged with PyInstaller console=False
if sys.stdout is None:
    sys.stdout = open(os.devnull, "w", encoding="utf-8")
if sys.stderr is None:
    sys.stderr = open(os.devnull, "w", encoding="utf-8")

import uvicorn
import webview

from backend.main import app


def find_free_port(start: int = 8000, end: int = 8099) -> int:
    for port in range(start, end + 1):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                sock.bind(("127.0.0.1", port))
                return port
            except OSError:
                continue
    return start


def _wait_for_server(url: str, timeout_s: float = 25.0) -> bool:
    health_url = f"{url}/api/health"
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        try:
            with urllib.request.urlopen(health_url, timeout=1.5) as resp:
                if resp.status == 200:
                    return True
        except Exception:
            time.sleep(0.15)
    return False


class DesktopApi:
    def __init__(self) -> None:
        self._window: webview.Window | None = None

    def set_window(self, window: webview.Window) -> None:
        self._window = window

    def save_base64_file(self, filename: str, data_b64: str) -> dict:
        if self._window is None:
            return {"saved": False, "error": "Window not ready"}

        ext = Path(filename).suffix.lower()
        if ext == ".png":
            file_types = ("PNG 圖片 (*.png)", "所有檔案 (*.*)")
        elif ext == ".xlsx":
            file_types = ("Excel 活頁簿 (*.xlsx)", "所有檔案 (*.*)")
        elif ext in (".stp", ".step"):
            file_types = ("STEP 檔案 (*.stp;*.step)", "所有檔案 (*.*)")
        else:
            file_types = ("所有檔案 (*.*)",)

        save_dialog_type = getattr(getattr(webview, "FileDialog", None), "SAVE", None)
        if save_dialog_type is None:
            save_dialog_type = getattr(webview, "SAVE_DIALOG", 20)

        result = self._window.create_file_dialog(
            save_dialog_type,
            save_filename=filename,
            file_types=file_types,
        )
        if not result:
            return {"saved": False, "cancelled": True}

        target_path = result[0] if isinstance(result, (list, tuple)) else str(result)
        raw_bytes = base64.b64decode(data_b64)
        Path(target_path).write_bytes(raw_bytes)
        return {"saved": True, "path": target_path}


def main() -> None:
    multiprocessing.freeze_support()

    port = find_free_port(8000, 8099)
    url = f"http://127.0.0.1:{port}"

    config = uvicorn.Config(
        app,
        host="127.0.0.1",
        port=port,
        log_level="warning",
        log_config=None,
    )
    server = uvicorn.Server(config)

    server_thread = threading.Thread(target=server.run, daemon=True)
    server_thread.start()

    _wait_for_server(url, timeout_s=25.0)

    api = DesktopApi()
    window = webview.create_window(
        title="CEI CED RF v0.8 — 3D STEP CAD 檢視與分析工作台",
        url=url,
        js_api=api,
        width=1440,
        height=900,
        min_size=(1024, 680),
        resizable=True,
        background_color="#8AA4C0",
    )
    api.set_window(window)

    try:
        webview.start(gui="edgechromium", debug=False)
    except Exception:
        webview.start(debug=False)
    finally:
        server.should_exit = True
        server_thread.join(timeout=2.0)
        os._exit(0)


if __name__ == "__main__":
    main()
