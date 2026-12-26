# Security policy / 安全策略

## Reporting privately

Use [GitHub private vulnerability reporting](https://github.com/wskgithub/term-manager/security/advisories/new)
when available. If the form is unavailable, request a private contact channel
from the maintainer without disclosing technical details in public.

Include the affected package or commit, platform, impact and minimal reproduction.
Remove credentials, private keys, shell history, internal names and user data.
Please allow time to investigate before public disclosure.

## Scope and support

Reports against the latest published version and current development branch,
including release candidates, are prioritized. Older versions receive fixes on
a best-effort basis. A candidate on a branch may not have a published download.

Relevant areas include IPC and navigation, tmux output handling, clipboard writes
(OSC 52), session files, plugin permissions, SSH options and distribution integrity.
Report upstream Electron or Chromium issues to the upstream project as well if
applicable. Review third-party plugins and commands before granting access.
Terminal text and session records may contain sensitive data.

## 中文

请优先通过 [GitHub 私密漏洞报告](https://github.com/wskgithub/term-manager/security/advisories/new)
联系维护者。如果入口不可用，请仅请求私下联系方式，避免在公开 Issue 披露漏洞细节。
请提供受影响版本或提交、系统环境、影响及最小复现步骤，移除密钥、历史命令和个人信息。
优先处理最新公开版本和当前开发分支（含候选版本）的问题，旧版本视情况处理。
