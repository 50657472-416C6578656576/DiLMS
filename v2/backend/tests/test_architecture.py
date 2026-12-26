"""Check every statement, including imports hidden in functions and type guards."""

import ast
from graphlib import TopologicalSorter
from pathlib import Path
from unittest import TestCase

ROOT = Path(__file__).resolve().parents[1]
META = {"__init__", "tests", "migrations"}


def imports(source: str, package: str) -> list[str]:
    result: list[str] = []
    for node in ast.walk(ast.parse(source)):
        if isinstance(node, ast.Import):
            result.extend(name.name for name in node.names)
        if isinstance(node, ast.ImportFrom):
            parts = package.split(".")
            prefix = parts[: len(parts) - node.level + 1] if node.level else []
            base = ".".join([*prefix, *([node.module] if node.module else [])])
            result.extend(f"{base}.{name.name}" for name in node.names)
    return result


def allowed(source: str, dependency: str) -> bool:
    local = source.split(".")
    target = dependency.split(".")
    if "domain" in local and target[0] in {
        "django",
        "ninja",
        "channels",
        "config",
        "workflows",
        "readmodels",
    }:
        return False
    if local[0] == "modules" and "api" not in local and target[0] in {"workflows", "readmodels"}:
        return False
    if target[0] != "modules":
        return True
    if local[0] == "modules" and local[1:2] == target[1:2]:
        return True
    return target[2:3] == ["public"]


class Boundaries(TestCase):
    def test_hidden_access_is_rejected(self) -> None:
        for bad in (
            "from modules.practice.models import Attempt",
            "from modules.practice import models",
            "import modules.practice.api as api",
            "from ..practice.models import Attempt",
        ):
            (dependency,) = imports("def inner():\n    " + bad, "modules.identity")
            self.assertFalse(allowed("modules.identity.access", dependency), bad)

    def test_public_contracts_and_no_cycles(self) -> None:
        graph: dict[str, set[str]] = {}
        for package in ("modules", "workflows", "readmodels"):
            for path in (ROOT / package).rglob("*.py"):
                parts = path.relative_to(ROOT).with_suffix("").parts
                if META.intersection(parts[:-1]):
                    continue
                source = ".".join(parts)
                for target in imports(path.read_text(), ".".join(parts[:-1])):
                    self.assertTrue(allowed(source, target), f"{source} -> {target}")
                    # API composition can consume multiple public interfaces.
                    # Below the adapters even a cycle of public interfaces is forbidden.
                    if package == "modules" and "api" not in parts and target.startswith("modules."):
                        other = target.split(".")[1]
                        if parts[1] != other:
                            graph.setdefault(parts[1], set()).add(other)
        tuple(TopologicalSorter(graph).static_order())
