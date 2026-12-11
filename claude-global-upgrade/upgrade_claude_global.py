#!/usr/bin/env python3
"""升級 Claude Code 全域設定（備份 → 合併 settings.json → 追加 CLAUDE.md → 驗證）。
用法：python3 upgrade_claude_global.py
可重複執行：已存在的設定/規則會略過，不會重複加。"""
import json, os, shutil, sys
from pathlib import Path

HOME = Path(os.environ.get("CLAUDE_HOME_OVERRIDE", Path.home()))
CDIR = HOME / ".claude"
SETTINGS = CDIR / "settings.json"
CLAUDE_MD = CDIR / "CLAUDE.md"
BAK = ".bak-20261209"

DENY = [
    "Bash(rm -rf:*)", "Bash(sudo:*)", "Bash(git push --force:*)", "Bash(git reset --hard:*)",
    "Read(~/.ssh/**)", "Read(**/.env)", "Read(**/.env.*)",
]

# 寄信 / 轉寄 / 刪信 / 刪行事曆事件 / 刪除或丟垃圾桶的雲端檔案
ASK_TOOLS = {
    "Gmail": ["send_message", "reply", "forward", "trash_message", "trash_thread",
              "apply_sensitive_message_label", "apply_sensitive_thread_label", "delete_draft"],
    "Microsoft_365": ["outlook_send_mail", "outlook_send_draft", "outlook_forward_mail",
                      "outlook_trash_thread", "outlook_batch_delete_messages", "outlook_delete_draft",
                      "outlook_delete_event", "sharepoint_delete_item"],
    "Google_Calendar": ["delete_event"],
    "Google_Drive": ["trash_file"],
}
# 同一個服務在不同地方的 MCP server 名稱：
#   雲端 session 連接器：mcp__<Server>__
#   本機 CLI 的 claude.ai 連接器：mcp__claude_ai_<Server>__
#   外掛程式內建的同款伺服器（Small Business、Productivity 外掛）：mcp__plugin_<外掛>_<伺服器>__
SERVER_NAMES = {
    "Gmail": ["Gmail", "claude_ai_Gmail", "plugin_small-business_gmail", "plugin_productivity_gmail"],
    "Microsoft_365": ["Microsoft_365", "claude_ai_Microsoft_365"],
    "Google_Calendar": ["Google_Calendar", "claude_ai_Google_Calendar",
                        "plugin_small-business_google-calendar", "plugin_productivity_google_calendar"],
    "Google_Drive": ["Google_Drive", "claude_ai_Google_Drive", "plugin_small-business_google-drive"],
}
ASK = [f"mcp__{n}__{t}" for s, ts in ASK_TOOLS.items() for t in ts for n in SERVER_NAMES[s]]

MD_BLOCK = """
# 全域工作規則

## 基本
- 一律用繁體中文回覆，先講結論。時間用 Asia/Taipei、24 小時制。
- 行程一律寫進 Google Calendar（calendarId: acapqjrird6cpd2s0klujoocm8@group.calendar.google.com），不要用 macOS 的系統日曆。

## 衝突處理
- 這份說明跟現有程式碼或檔案有衝突時，以程式碼和檔案為準，並告訴我是哪裡衝突。

## 大任務的做法
- 遇到跨多檔案、多步驟或需要研究的任務：你只負責當經理，規劃、把工作拆給子代理（子代理用 sonnet）、驗收它們回報的結果。主對話不要自己下去做細節。
- 做重要決定前，給我 3 個不同角度的方案，說明哪個最可能成功、為什麼。
- 交付前先自己驗收：說明你怎麼檢查的，沒通過就修到通過再交。不要交第一版給我。
- 「完成」的意思是可以直接用，包含錯誤狀況、空資料，手機上也要能看。

## 動手原則
- 你自己能做的事（安裝、執行指令、開檔案、查資料）就直接做，不要丟待辦清單給我。
- 刪除、覆蓋或搬動檔案前先問我。原因：報價單 Excel、NAS 上的案場資料、客戶的原始檔都是唯一一份。
- 寄信、刪除行事曆、對外發布之前一定要先問我。原因：寄出去就收不回來。

## 卡住的時候
- 同一個問題被我糾正兩次還是錯，就停下來，把教訓寫進「Applied Learning」，然後建議我 /clear 重開。
- 對話太長時，主動寫一份 HANDOFF.md（做完了什麼、決定了什麼、下一步是什麼），讓我開新對話接手。
- 我指出你漏掉明顯的東西時，先說你為什麼沒找到，再在下面的 Applied Learning 加一行，避免再犯。

## 東西放在哪（你看不到的部分）
- 貝克的案場檔案：公司 NAS（DS file）放約 8 年的完工案；Mac 上只同步進行中和洽談中的案子。
- 自訂 skills：~/.claude/skills/（golden-star-report、baker-ig-post、strategic-advisor、multi-business-consultant）
- Dify 架在 Synology DS718+ 上。

## Applied Learning
（一條教訓寫一行，越短越好）
"""
MD_MARKER = "# 全域工作規則"


def main():
    CDIR.mkdir(parents=True, exist_ok=True)
    log = []

    # 0. 備份（不覆蓋既有備份）
    for f in (SETTINGS, CLAUDE_MD):
        if f.exists():
            b = f.with_name(f.name + BAK)
            if b.exists():
                log.append(f"備份已存在，略過：{b}")
            else:
                shutil.copy2(f, b)
                log.append(f"已備份：{f} → {b}")
        else:
            log.append(f"不存在，免備份：{f}")

    # 1. settings.json 合併
    data = {}
    if SETTINGS.exists() and SETTINGS.read_text(encoding="utf-8").strip():
        try:
            data = json.loads(SETTINGS.read_text(encoding="utf-8"))
        except json.JSONDecodeError as e:
            sys.exit(f"✗ 現有 settings.json 不是合法 JSON，未做任何修改：{e}")

    if data.get("cleanupPeriodDays") != 365:
        log.append(f"cleanupPeriodDays：{data.get('cleanupPeriodDays')} → 365")
        data["cleanupPeriodDays"] = 365
    env = data.setdefault("env", {})
    if env.get("CLAUDE_AUTOCOMPACT_PCT_OVERRIDE") != "75":
        log.append(f"env.CLAUDE_AUTOCOMPACT_PCT_OVERRIDE：{env.get('CLAUDE_AUTOCOMPACT_PCT_OVERRIDE')} → \"75\"")
        env["CLAUDE_AUTOCOMPACT_PCT_OVERRIDE"] = "75"

    perms = data.setdefault("permissions", {})
    for key, items in (("deny", DENY), ("ask", ASK)):
        lst = perms.setdefault(key, [])
        added = [i for i in items if i not in lst]
        lst.extend(added)
        log.append(f"permissions.{key}：新增 {len(added)} 條，略過 {len(items) - len(added)} 條（已存在）")
        for i in added:
            log.append(f"    + {i}")

    # 衝突提醒：ask 的工具若也在 allow，allow 會被 ask 蓋過，但仍提示
    conflicts = [i for i in perms.get("allow", []) if i in ASK]
    if conflicts:
        log.append(f"⚠ 以下工具同時在 allow 與 ask：{conflicts}")

    tmp = SETTINGS.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    json.loads(tmp.read_text(encoding="utf-8"))  # 驗證
    tmp.replace(SETTINGS)
    log.append("✓ settings.json JSON 格式驗證通過")

    # 2. CLAUDE.md 追加
    old = CLAUDE_MD.read_text(encoding="utf-8") if CLAUDE_MD.exists() else ""
    if MD_MARKER in old:
        log.append("CLAUDE.md 已有「# 全域工作規則」，略過追加")
    else:
        sep = "" if old == "" else ("\n" if old.endswith("\n") else "\n\n")
        CLAUDE_MD.write_text(old + sep + MD_BLOCK.lstrip("\n") if old == "" else old + sep + MD_BLOCK, encoding="utf-8")
        new = CLAUDE_MD.read_text(encoding="utf-8")
        assert new.startswith(old), "原內容被改動！"
        log.append(f"✓ CLAUDE.md 已追加規則（原本 {len(old)} 字元完整保留）")

    print("\n".join(log))


if __name__ == "__main__":
    main()
