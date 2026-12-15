"""靜態網站裡，連到沒有輸出的頁面的連結改成一般文字，不留會 404 的連結。"""
from app.static_site.links import unlink_missing_pages

KEPT = {"Kept0001"}


def test_a_wikilink_to_a_missing_page_becomes_its_label():
    content = "see [[Gone0001|the plan]] and [[Kept0001|kept]]\n"

    assert unlink_missing_pages(content, KEPT) == "see the plan and [[Kept0001|kept]]\n"


def test_a_wikilink_without_a_label_becomes_its_target_text():
    assert unlink_missing_pages("[[Gone0001]]\n", KEPT) == "Gone0001\n"


def test_a_wikilink_in_a_table_cell_keeps_the_row_intact():
    content = "| a | b |\n|---|---|\n| [[Gone0001\\|plan]] | x |\n"

    assert unlink_missing_pages(content, KEPT) == "| a | b |\n|---|---|\n| plan | x |\n"


def test_a_transclusion_of_a_missing_page_is_removed():
    content = "before\n\n![[Gone0001]]\n\n![[Kept0001]]\n"

    assert unlink_missing_pages(content, KEPT) == "before\n\n\n\n![[Kept0001]]\n"


def test_a_markdown_link_to_a_missing_page_becomes_its_text():
    content = "[plan](/page/Gone0001#steps) and [kept](/page/Kept0001)\n"

    assert unlink_missing_pages(content, KEPT) == "plan and [kept](/page/Kept0001)\n"


def test_a_markdown_link_with_a_title_or_angle_brackets_is_recognised():
    content = '[a](</page/Gone0001>) [b](/page/Gone0001/edit "Title")\n'

    assert unlink_missing_pages(content, KEPT) == "a b\n"


def test_links_inside_code_are_left_alone():
    content = "`[[Gone0001]]`\n\n```\n[x](/page/Gone0001)\n```\n"

    assert unlink_missing_pages(content, KEPT) == content


def test_images_and_other_links_are_left_alone():
    content = "![shot](/api/media/a.png) [site](https://example.com/page/Gone0001)\n"

    assert unlink_missing_pages(content, KEPT) == content
