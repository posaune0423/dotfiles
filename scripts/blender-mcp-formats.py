"""Expose Python syntax trees and lossless config edits to the Bun provisioner."""

import ast
import json
import sys
from copy import deepcopy
from pathlib import Path

import tomlkit


def addon_info(source):
    try:
        nodes = ast.parse(source).body
        metadata = next(
            ast.literal_eval(n.value)
            for n in nodes
            if isinstance(n, ast.Assign)
            and any(isinstance(t, ast.Name) and t.id == "bl_info" for t in n.targets)
        )
    except (SyntaxError, ValueError, StopIteration):
        return None
    if not isinstance(metadata, dict):
        return None
    return {
        "name": metadata.get("name") if isinstance(metadata.get("name"), str) else None,
        "author": metadata.get("author") if isinstance(metadata.get("author"), str) else None,
        "classes": [n.name for n in nodes if isinstance(n, ast.ClassDef)],
    }


if __name__ == "__main__":
    operation = sys.argv[1]
    if operation == "addon":
        print(json.dumps(addon_info(sys.stdin.buffer.read())))
    elif operation == "resolve":
        print(Path(sys.argv[2]).resolve(), end="")
    elif operation == "expanduser":
        print(Path(sys.argv[2]).expanduser(), end="")
    else:
        edits = json.loads(sys.stdin.buffer.readline()) if operation == "render" else []
        source = sys.stdin.buffer.read()
        toml = sys.argv[2] == "toml"
        doc = tomlkit.parse(source.decode()) if toml else json.loads(source)
        if operation == "view":
            # Only the read-only view crosses JSON. Dates, large numbers and TOML
            # trivia in the source stay with the original parser when applying edits.
            view = json.dumps(doc, default=str)
            print(json.dumps(json.loads(view, parse_constant=str)))
        elif operation == "render":
            before = deepcopy(doc.unwrap() if toml else doc)
            for keys, *value in edits:
                table = doc
                for key in keys[:-1]:
                    table = table.setdefault(key, {})
                if value:
                    table[keys[-1]] = value[0]
                else:
                    del table[keys[-1]]
            if before != doc:
                rendered = tomlkit.dumps(doc) if toml else json.dumps(doc, ensure_ascii=False, indent=2) + "\n"
                sys.stdout.buffer.write(rendered.encode())
