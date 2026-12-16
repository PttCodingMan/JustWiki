"""把 wiki 的頁面輸出成靜態網站：前端的建置結果加上預先存好的 API 回應。

這個 package 的大部分程式在自己的程序裡執行（`python -m app.static_site`），對著一個
暫存的資料目錄啟動 JustWiki，所以這裡不能在 import 時讀 app.config；設定環境變數
之前 import 到它，就會讀到主程序的資料庫。
"""
