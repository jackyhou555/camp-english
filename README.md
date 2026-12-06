# 軍中多益離線特訓（Camp English PWA）

專為 **iPhone (Safari)** 在軍中「網路不穩／完全離線、零碎時間、微光環境」打造的多益英文練習 PWA（漸進式網頁應用程式）。

## 核心功能

1. **單字／片語智慧記憶卡（SM-2 間隔重複）**：依「忘了 / 模糊 / 記得 / 秒殺」動態排程複習，支援「我的講義 / 精選擴充」來源與「500+ / 700+ / 860+」難度切換。
2. **離線聽力與發音練習**：採用 iOS 原生 `Web Speech API`，免連網支援美式（US）／英式（UK）與 `0.7x ~ 1.15x` 語速，提供「聽音選中文」與「聽音辨單字」雙模式。
3. **多益文法與克漏字快刷（Part 5 / Part 6）**：每回合 5 題（2～3 分鐘完成），即時顯示考點與精簡中文解析。
4. **自動錯題本與弱點特訓**：答錯自動收錄，特訓模式連續答對 2 次自動畢業移出。
5. **版權安全隔離**：補習班講義整理為本機 `local-data/personal-pack.json`（已列入 `.gitignore`，不會上傳至公開 GitHub），僅匯入存在你 iPhone 本機 `IndexedDB` 中。

---

## 一、放假更新你的個人教材包（Windows 電腦）

當你在 `f:\My Drive\多益英文` 放入新的 Word 或 PDF 講義後，打開終端機執行：

```powershell
python "f:\My Drive\多益英文\english-camp-pwa\scripts\extract_materials.py"
```

腳本會重新掃描並產出最新的 `english-camp-pwa\local-data\personal-pack.json`。

---

## 二、部署到免費 GitHub Pages（只要做一次）

1. 在 GitHub 建立一個新的公開儲存庫（例如 `camp-english`）。
2. 在 `f:\My Drive\多益英文\english-camp-pwa` 目錄打開終端機執行：

```powershell
cd "f:\My Drive\多益英文\english-camp-pwa"
git init
git add .
git commit -m "Initial Camp English PWA"
git branch -M main
git remote add origin https://github.com/<你的帳號>/camp-english.git
git push -u origin main
```

> 安心提醒：`.gitignore` 已自動排除 `local-data/`，你的私人補習班講義不會被推送到 GitHub。

3. 進入 GitHub 儲存庫的 **Settings → Pages**，在 **Build and deployment → Branch** 選擇 `main` 與 `/ (root)`，點 **Save**。
4. 約 1 分鐘後即可取得你的專屬網址：`https://<你的帳號>.github.io/camp-english/`。

---

## 三、在 iPhone 上安裝為離線 App

1. 在有網路時，用 **iPhone Safari** 開啟你的 GitHub Pages 網址。
2. 等待右上角狀態燈變成綠色 **`✓ 離線就緒`**。
3. 點擊 Safari 底部中央的 **分享按鈕 → 加入主畫面**。
4. 把電腦上的 `local-data\personal-pack.json` 透過 Google Drive（iPhone 檔案 App）或 AirDrop 傳到手機。
5. 從主畫面打開「多益特訓」→ 切到「錯題＆設定」→ 點 **📂 匯入 personal-pack.json**，1,700+ 筆個人講義單字即永久存入本機！
6. **（強烈建議）下載 iPhone 離線高音質發音**：
   - iPhone「設定 → 輔助使用 → 語音內容 → 聲音 → 英文」
   - 下載 **Samantha（增強版）**（美式）與 **Daniel（增強版）**（英式）
   - 之後就算開飛航模式，也能聽到非常自然的發音！
