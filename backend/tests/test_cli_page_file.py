"""jw 的頁面檔格式：front matter + 原樣的 content_md。"""
import pytest

from justwiki_cli.page_file import FormatError, PageFile, parse, render


@pytest.mark.parametrize(
    "page",
    [
        PageFile(title="管理員指南", parent="Xy12AbCd", content="# 標題\n\n內文\n", order=3, public=True),
        PageFile(title='引號 "與" 冒號: 與 #', parent=None, content="沒有結尾換行", order=0, public=False),
        PageFile(title="Leading newline", parent=None, content="\n開頭有空行\n---\n中間有分隔線\n", order=1, public=False),
        PageFile(title="Empty", parent="aB3xK9pQ", content="", order=0, public=False),
        PageFile(title="新頁面", parent=None, content="還沒推送\n"),
    ],
)
def test_render_then_parse_returns_the_same_page(page):
    assert parse(render(page)) == page


def test_render_writes_the_documented_layout():
    page = PageFile(title="管理員指南", parent="Xy12AbCd", content="內文\n", order=3, public=False)
    assert render(page) == (
        "---\n"
        'title: "管理員指南"\n'
        "parent: Xy12AbCd\n"
        "order: 3\n"
        "public: false\n"
        "---\n"
        "\n"
        "內文\n"
    )


def test_parse_accepts_a_bare_title_written_by_hand():
    page = parse("---\ntitle: 新的頁面\nparent: Xy12AbCd\n---\n\n內文\n")
    assert page == PageFile(title="新的頁面", parent="Xy12AbCd", content="內文\n")


def test_parse_rejects_text_without_front_matter():
    with pytest.raises(FormatError):
        parse("# 只有內文\n")


def test_parse_rejects_unknown_keys():
    with pytest.raises(FormatError, match="author"):
        parse('---\ntitle: "A"\nauthor: someone\n---\n\n')


def test_parse_rejects_a_missing_title():
    with pytest.raises(FormatError, match="title"):
        parse("---\nparent: Xy12AbCd\n---\n\nbody\n")


def test_parse_reads_windows_line_endings_as_the_same_page():
    page = PageFile(title="A", parent=None, content="line 1\nline 2\n", order=0, public=False)
    assert parse(render(page).replace("\n", "\r\n")) == page


@pytest.mark.parametrize("parent", ["中文頁", "has space", "../x"])
def test_parse_rejects_a_parent_that_is_not_a_slug(parent):
    with pytest.raises(FormatError, match="parent"):
        parse(f"---\ntitle: A\nparent: {parent}\n---\n\n")


def test_publish_date_and_tags_are_written_after_the_other_keys():
    page = PageFile(
        title="Moved post", parent="Xy12AbCd", content="body\n",
        published="2019-05-04 10:00:00", tags=("rust", "雜記"),
    )

    assert render(page) == (
        "---\n"
        'title: "Moved post"\n'
        "parent: Xy12AbCd\n"
        "published: 2019-05-04 10:00:00\n"
        'tags: ["rust", "雜記"]\n'
        "---\n"
        "\n"
        "body\n"
    )
    assert parse(render(page)) == page


def test_a_page_without_tags_or_publish_date_leaves_both_keys_out():
    text = render(PageFile(title="Plain", parent=None, content="x\n"))

    assert "published" not in text and "tags" not in text
    assert parse(text).tags == ()


@pytest.mark.parametrize("line", ['tags: rust', 'tags: [1, 2]', 'tags: ["ok", ""]', "published: "])
def test_tags_must_be_a_list_of_names_and_a_publish_date_must_have_a_value(line):
    with pytest.raises(FormatError):
        parse(f'---\ntitle: "T"\n{line}\n---\n\nbody\n')
