# Skill 工作流（skill-panel）

一個 Claude Code mod：在對話旁邊開一個面板，把 skill／斜線指令串成**有順序的工作流**，用的時候照著逐步勾選，不漏掉任何一步。

## 功能

- **工作流**：建立工作流、加入多個有序指令，每一步可寫提醒（⚑），可用 ↑↓ 調整順序。
- **搜尋與推薦**：用名稱、說明或分類搜尋指令，或點分類標籤篩選；搜尋框空著時會依你的其他工作流推薦下一步（「常接在 /x 後」「你常用」「同分類」）。
- **使用模式**：逐步勾選、進度條、標示「下一步」，可直接按「▶ 執行」跑該指令；可重設勾選。
- **指令總覽**：所有指令依分類列出，每個指令的說明與分類可以自己改寫（只影響面板顯示）。
- 工作流、說明與進度都會保存，跨對話保留。

## 安裝

在終端機的 Claude Code 輸入：

```
/plugin install skill-panel --marketplace shih0719/claude-skill-workflow
```

出現 `Add marketplace?` 時按 `y`，再選安裝範圍（建議 user）。

或在 shell 中：

```
claude plugin install skill-panel --marketplace shih0719/claude-skill-workflow
```

在 Claude 桌面版（`/plugin` 無法使用時）：點輸入框旁的 **+** → **Plugins** → **Add marketplace**，填 `shih0719/claude-skill-workflow`，再 **Add plugin**。

## 使用

- 開新對話時面板會自動打開。
- 輸入 `/skill-panel` 重新打開；`/skill-panel 工作流名稱` 直接打開該工作流。

## 授權

MIT
