"""jw：把 JustWiki 的頁面和本機的 Markdown 資料夾雙向同步。"""
import argparse
import asyncio
import os
import sys
from collections.abc import Mapping
from pathlib import Path
from typing import TextIO

import httpx

from justwiki_cli import commands
from justwiki_cli.api import Api, ApiError
from justwiki_cli.merge import MergeError
from justwiki_cli.page_file import FormatError
from justwiki_cli.workspace import WorkspaceError, find_root

EXIT_USAGE = 2


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="jw",
        description="Sync JustWiki pages with a folder of Markdown files. "
        "Reads the site from JW_URL and a jwk_ API token from JW_TOKEN.",
    )
    sub = parser.add_subparsers(dest="command", required=True)
    clone = sub.add_parser("clone", help="create a workspace with the pages you can read")
    clone.add_argument("--subtree", metavar="SLUG", help="only this page and the pages under it")
    clone.add_argument("dir", nargs="?", default="justwiki")
    sub.add_parser("status", help="list pages changed locally or on the server")
    diff = sub.add_parser("diff", help="show local edits since the last sync")
    diff.add_argument("files", nargs="*")
    sub.add_parser("pull", help="bring in server changes, merging them with local edits")
    push = sub.add_parser("push", help="send local edits to the server")
    push.add_argument("--allow-delete", action="store_true", help="move pages whose files were deleted to the trash")
    open_ = sub.add_parser("open", help="open a page in the browser")
    open_.add_argument("file")
    return parser


async def run(
    argv: list[str],
    *,
    cwd: Path,
    env: Mapping[str, str],
    out: TextIO,
    transport: httpx.AsyncBaseTransport | None = None,
) -> int:
    try:
        args = _parser().parse_args(argv)
    except SystemExit as e:
        return e.code

    url, token = env.get("JW_URL"), env.get("JW_TOKEN")
    if not url or not token:
        print("set JW_URL to the site address and JW_TOKEN to a jwk_ API token", file=out)
        return EXIT_USAGE

    if args.command == "clone":
        target = cwd / args.dir
        if target.exists() and any(target.iterdir()):
            print(f"{target} is not empty", file=out)
            return EXIT_USAGE
    else:
        root = find_root(cwd)
        if root is None:
            print("not inside a jw workspace; create one with jw clone", file=out)
            return EXIT_USAGE

    report = commands.Report(out)
    try:
        async with Api(url, token, transport) as api:
            match args.command:
                case "clone":
                    await commands.clone(api, target, args.subtree, report)
                case "status":
                    await commands.status(api, root, report)
                case "diff":
                    await commands.diff(api, root, args.files, report)
                case "pull":
                    await commands.pull(api, root, report)
                case "push":
                    await commands.push(api, root, args.allow_delete, report)
                case "open":
                    commands.open_page(api.base_url, root, args.file, report)
    except (ApiError, WorkspaceError, MergeError, FormatError, httpx.HTTPError) as e:
        report.problem(str(e))
    return report.exit_code


def main() -> None:
    sys.exit(asyncio.run(run(sys.argv[1:], cwd=Path.cwd(), env=os.environ, out=sys.stdout)))
