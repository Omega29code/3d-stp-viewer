# -*- mode: python ; coding: utf-8 -*-
import os
from pathlib import Path

import pefile
from PyInstaller.utils.hooks import collect_all, collect_data_files, collect_submodules

ROOT = Path(SPECPATH).resolve()
VENV_SP = ROOT / ".venv" / "Lib" / "site-packages"


def collect_ocp_dll_closure():
    ocp_dir = VENV_SP / "cadquery_ocp.libs"
    vtk_dir = VENV_SP / "vtk.libs"
    ocp_pyd = VENV_SP / "OCP" / "OCP.cp311-win_amd64.pyd"

    ocp_map = {f.lower(): f for f in os.listdir(ocp_dir)} if ocp_dir.is_dir() else {}
    vtk_map = {f.lower(): f for f in os.listdir(vtk_dir)} if vtk_dir.is_dir() else {}

    visited = set()
    binaries = []
    stack = [str(ocp_pyd)]

    while stack:
        path = stack.pop()
        base_low = os.path.basename(path).lower()
        if base_low in visited:
            continue
        visited.add(base_low)

        try:
            pe = pefile.PE(path, fast_load=True)
            pe.parse_data_directories(
                directories=[pefile.DIRECTORY_ENTRY["IMAGE_DIRECTORY_ENTRY_IMPORT"]]
            )
            imports = getattr(pe, "DIRECTORY_ENTRY_IMPORT", [])
        except Exception:
            imports = []

        for entry in imports:
            dll_low = entry.dll.decode("ascii", "ignore").lower()
            if dll_low in ocp_map and dll_low not in visited:
                real = ocp_map[dll_low]
                full = str(ocp_dir / real)
                binaries.append((full, "cadquery_ocp.libs"))
                stack.append(full)
            elif dll_low in vtk_map and dll_low not in visited:
                real = vtk_map[dll_low]
                full = str(vtk_dir / real)
                binaries.append((full, "vtk.libs"))
                stack.append(full)

    return binaries


extra_binaries = collect_ocp_dll_closure()
extra_datas = [
    (str(ROOT / "frontend" / "dist"), "frontend/dist"),
    (str(ROOT / "sample_assembly.stp"), "."),
]
extra_datas += collect_data_files("OCP", include_py_files=False)

hidden_imports = [
    "backend",
    "backend.main",
    "backend.models",
    "backend.session_store",
    "backend.step_engine",
    "backend.geometry_ops",
    "backend.exporters",
    "OCP",
    "OCP.OCP",
    "uvicorn",
    "uvicorn.logging",
    "uvicorn.loops",
    "uvicorn.loops.auto",
    "uvicorn.protocols",
    "uvicorn.protocols.http",
    "uvicorn.protocols.http.auto",
    "uvicorn.protocols.http.h11_impl",
    "uvicorn.protocols.websockets",
    "uvicorn.protocols.websockets.auto",
    "uvicorn.lifespan",
    "uvicorn.lifespan.on",
    "uvicorn.lifespan.off",
    "multipart",
    "python_multipart",
    "openpyxl",
]
hidden_imports += collect_submodules("OCP")

for pkg in ("webview", "clr_loader", "pythonnet"):
    d, b, h = collect_all(pkg)
    extra_datas += d
    extra_binaries += b
    hidden_imports += h

a = Analysis(
    [str(ROOT / "launcher.py")],
    pathex=[str(ROOT)],
    binaries=extra_binaries,
    datas=extra_datas,
    hiddenimports=hidden_imports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[
        "vtk",
        "vtkmodules",
        "casadi",
        "cadquery",
        "scipy",
        "matplotlib",
        "pandas",
        "trame",
        "trame_vtk",
        "trame_client",
        "trame_common",
        "trame_server",
        "pytest",
        "tkinter",
        "IPython",
        "jupyter",
        "PIL",
    ],
    noarchive=False,
    optimize=0,
)

pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    a.binaries,
    a.datas,
    [],
    name="3D_STP_Viewer_CEI_CED_RF_v0.8",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    upx_exclude=[],
    runtime_tmpdir=None,
    console=False,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
)
