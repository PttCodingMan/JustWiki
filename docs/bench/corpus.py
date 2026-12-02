"""Deterministic multilingual corpus + query set with substring ground truth."""
import random
import re

FILLER = {
    "zh": [
        "今天下午開會討論了下一季的工作安排。",
        "這份文件說明團隊內部的溝通方式與注意事項。",
        "如果遇到問題，請先查看常見問答再提出需求。",
        "新進同仁報到後，第一週會由導師帶領熟悉環境。",
        "我們每兩週會整理一次會議紀錄並公告在群組裡。",
        "專案的時程有些延誤，主要是因為需求變更太頻繁。",
        "請大家在週五前回覆調查表，方便統計人數。",
        "辦公室的冷氣維修完成，下週一恢復正常使用。",
        "客戶回饋整體滿意，但希望操作介面再簡單一點。",
        "這個月的預算已經用掉七成，請節制非必要支出。",
        "設計稿已經更新，請前端同仁依照新版調整樣式。",
        "測試環境偶爾會很慢，建議避開下午尖峰時段。",
    ],
    "ja": [
        "今日の午後に来期の作業計画について話し合いました。",
        "この資料はチーム内のコミュニケーションのルールをまとめたものです。",
        "問題が発生した場合は、まずよくある質問を確認してください。",
        "新しいメンバーは最初の一週間、メンターと一緒に環境に慣れます。",
        "二週間ごとに議事録を整理してグループに共有しています。",
        "仕様変更が多かったため、プロジェクトのスケジュールが少し遅れています。",
        "金曜日までにアンケートに回答してください。",
        "オフィスのエアコンの修理が終わり、来週から使えます。",
        "お客様からは概ね好評ですが、画面をもっと簡単にしてほしいとの声がありました。",
        "今月の予算はすでに七割を使ったので、不要な出費は控えてください。",
        "デザイン案が更新されたので、フロントエンドの担当者は調整をお願いします。",
        "テスト環境は午後になると遅くなることがあります。",
    ],
    "ko": [
        "오늘 오후에 다음 분기 업무 계획에 대해 회의를 했습니다.",
        "이 문서는 팀 내부의 소통 방식과 주의 사항을 설명합니다.",
        "문제가 생기면 먼저 자주 묻는 질문을 확인해 주세요.",
        "신입 사원은 첫 주 동안 멘토와 함께 환경에 적응합니다.",
        "우리는 2주마다 회의록을 정리해서 공유합니다.",
        "요구 사항이 자주 바뀌어서 프로젝트 일정이 조금 늦어졌습니다.",
        "금요일까지 설문에 답해 주세요.",
        "사무실 에어컨 수리가 끝나서 다음 주부터 사용할 수 있습니다.",
        "고객 반응은 대체로 좋지만 화면을 더 간단하게 해 달라는 의견이 있었습니다.",
        "이번 달 예산을 이미 70% 사용했으니 불필요한 지출은 줄여 주세요.",
        "디자인 시안이 바뀌었으니 프런트엔드 담당자는 스타일을 맞춰 주세요.",
        "테스트 환경은 오후에 가끔 느려집니다.",
    ],
    "en": [
        "We met this afternoon to talk about next quarter's plans.",
        "This document explains how the team communicates and what to watch out for.",
        "If you run into a problem, check the FAQ before filing a request.",
        "New hires spend their first week with a mentor getting used to things.",
        "Meeting notes are collected every two weeks and shared with the group.",
        "The schedule slipped a little because requirements kept changing.",
        "Please answer the survey by Friday so we can count heads.",
        "The office air conditioning has been repaired and works again on Monday.",
        "Customers are mostly happy but would like a simpler interface.",
        "We have already spent seventy percent of this month's budget.",
        "The mockups were updated, so frontend folks please adjust the styles.",
        "The test environment is sometimes slow in the afternoon.",
    ],
}


def _ko_obj(kw):
    last = kw[-1]
    if "가" <= last <= "힣":
        return kw + ("을" if (ord(last) - 0xAC00) % 28 else "를")
    return kw + "을"


NEEDLE_SENT = {
    "zh": ["這次我們把{kw}的流程整理成文件。", "關於{kw}，請參考下面的步驟說明。",
           "上週{kw}出了一點狀況，已經處理完畢。", "主管希望大家多注意{kw}相關的細節。"],
    "ja": ["今回は{kw}の手順をドキュメントにまとめました。", "{kw}については、以下の説明を参照してください。",
           "先週{kw}で少し問題がありましたが、すでに対応済みです。", "上司は{kw}に関する細かい点に注意するよう求めています。"],
    "ko": ["이번에 {obj} 정리한 문서를 만들었습니다.", "{kw}에 대해서는 아래 설명을 참고해 주세요.",
           "지난주 {kw}에서 문제가 있었지만 이미 해결했습니다.", "팀장님은 {kw} 관련 세부 사항에 주의해 달라고 했습니다."],
    "en": ["This time we wrote up the {kw} process.", "For {kw}, see the steps below.",
           "Last week the {kw} had a small issue, which is now fixed.", "The manager asked everyone to watch the {kw} details."],
}

TITLE_TPL = {
    "zh": ["{kw}說明", "關於{kw}的整理", "{kw}常見問題"],
    "ja": ["{kw}の説明", "{kw}についてのまとめ", "{kw}のよくある質問"],
    "ko": ["{kw} 안내", "{kw} 정리", "{kw} 자주 묻는 질문"],
    "en": ["{kw} guide", "Notes on {kw}", "{kw} FAQ"],
}
PLAIN_TITLE = {
    "zh": ["週會紀錄", "團隊公告", "新人須知", "專案進度", "辦公室事項"],
    "ja": ["週次ミーティング記録", "チームのお知らせ", "新人向けガイド", "プロジェクト進捗", "オフィスの連絡事項"],
    "ko": ["주간 회의록", "팀 공지", "신입 안내", "프로젝트 진행 상황", "사무실 안내"],
    "en": ["Weekly meeting", "Team notice", "Onboarding", "Project status", "Office notes"],
}

NEEDLES = {
    "zh": ["部署", "權限設定", "資料庫備份", "單一登入", "版本紀錄", "搜尋功能", "伺服器", "知識管理"],
    "ja": ["デプロイ", "権限設定", "バックアップ", "シングルサインオン", "変更履歴", "検索機能", "サーバー", "ナレッジ管理"],
    "ko": ["배포", "권한 설정", "백업", "단일 로그인", "버전 기록", "검색 기능", "서버", "지식 관리"],
    "en": ["deployment", "permissions", "database backup", "single sign-on", "version history",
           "search feature", "server", "knowledge management"],
}

# (query, kind) — kind is only a label for the report
QUERIES = {
    "zh": [("部署", "整詞"), ("伺服器", "整詞"), ("單一登入", "整詞"), ("知識管理", "整詞"),
           ("權限", "詞的一部分"), ("備份", "詞的一部分"), ("搜尋", "詞的一部分"),
           ("部署 伺服器", "兩個詞")],
    "ja": [("デプロイ", "整詞"), ("サーバー", "整詞"), ("シングルサインオン", "整詞"), ("ナレッジ管理", "整詞"),
           ("権限", "詞的一部分"), ("履歴", "詞的一部分"), ("検索", "詞的一部分"),
           ("デプロイ サーバー", "兩個詞")],
    "ko": [("배포", "整詞+助詞"), ("서버", "整詞+助詞"), ("백업", "整詞+助詞"), ("권한", "整詞"),
           ("로그인", "整詞"), ("검색", "整詞"), ("지식 관리", "兩個詞"),
           ("배포 서버", "兩個詞")],
    "en": [("deployment", "word"), ("server", "word"), ("permissions", "word"), ("backup", "word"),
           ("history", "word"), ("search", "word"), ("knowledge management", "two words"),
           ("deployment server", "two words")],
}


def build(per_lang=250, seed=42):
    rnd = random.Random(seed)
    pages = []
    for lang in ("zh", "ja", "ko", "en"):
        for i in range(per_lang):
            kws = rnd.sample(NEEDLES[lang], rnd.choice([0, 1, 1, 2]))
            if kws and rnd.random() < 0.3:
                title = rnd.choice(TITLE_TPL[lang]).format(kw=kws[0])
            else:
                title = rnd.choice(PLAIN_TITLE[lang])
            title = f"{title} {lang.upper()}-{i:03d}"
            paras = []
            for _ in range(rnd.randint(3, 5)):
                sents = rnd.sample(FILLER[lang], rnd.randint(2, 4))
                paras.append(sents)
            for kw in kws:
                s = rnd.choice(NEEDLE_SENT[lang]).format(kw=kw, obj=_ko_obj(kw) if lang == "ko" else kw)
                p = rnd.choice(paras)
                p.insert(rnd.randint(0, len(p)), s)
            sep = " " if lang in ("en", "ko") else ""
            body = "\n\n".join(sep.join(p) for p in paras)
            pages.append({"key": f"{lang}-{i:03d}", "lang": lang, "title": title, "body": body})
    return pages


def matches(page, query, lang):
    text = (page["title"] + "\n" + page["body"]).lower()
    terms = query.lower().split()
    if lang == "en":
        return all(re.search(r"\b" + re.escape(t) + r"\b", text) for t in terms)
    return all(t in text for t in terms)


def truth(pages, query, lang):
    return {p["key"] for p in pages if matches(p, query, lang)}
