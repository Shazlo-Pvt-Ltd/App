"""Loads the stand-in for the vendor-admin service, which lives with the contract (contracts/stub/)
and shares no code with Core."""

import importlib.util
import sys
from pathlib import Path
from types import ModuleType

STUB_DIR = Path(__file__).resolve().parents[4] / "contracts" / "stub"


def load(name: str) -> ModuleType:
    module_name = f"contract_stub_{name}"
    if module_name not in sys.modules:
        # The checker imports the stub by its plain name, as it does when run from the folder.
        if str(STUB_DIR) not in sys.path:
            sys.path.insert(0, str(STUB_DIR))
        spec = importlib.util.spec_from_file_location(module_name, STUB_DIR / f"{name}.py")
        assert spec is not None and spec.loader is not None
        module = importlib.util.module_from_spec(spec)
        sys.modules[module_name] = module
        spec.loader.exec_module(module)
    return sys.modules[module_name]
