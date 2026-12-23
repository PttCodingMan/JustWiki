"""What the MCP tools return."""
from pydantic import BaseModel


class PageRef(BaseModel):
    slug: str
    title: str


class PageList(BaseModel):
    pages: list[PageRef]


class SearchHit(PageRef):
    snippet: str
    updated_at: str | None
    path: list[str]


class SearchResults(BaseModel):
    results: list[SearchHit]
    total: int


class FoundPassage(PageRef):
    headings: list[str]
    anchor: str | None
    text: str


class FoundPassages(BaseModel):
    passages: list[FoundPassage]


class OutlineSection(BaseModel):
    level: int
    heading: str
    anchor: str
    chars: int


class PageOutline(PageRef):
    version: int
    sections: list[OutlineSection]


class PageContent(PageRef):
    content_md: str
    # The section content_md is limited to; null when it is the whole page.
    section: str | None
    version: int
    updated_at: str | None
    author_name: str | None
    tags: list[str]
    # 部落格底下的葉子是文章，中間的頁面是路徑；文章沒有 published_at 時以 created_at 為發布日期
    is_blog: bool
    published_at: str | None
    created_at: str | None


class BrokenLink(BaseModel):
    source_slug: str
    source_title: str
    target_slug: str


class BrokenLinks(BaseModel):
    links: list[BrokenLink]


class PageTags(BaseModel):
    slug: str
    tags: list[str]


class PageAliases(BaseModel):
    slug: str
    aliases: list[str]


class PageVersion(BaseModel):
    version: int
    title: str
    replaced_at: str | None
    replaced_by: str | None


class PageVersions(BaseModel):
    versions: list[PageVersion]
    total: int
    current_version: int


class PageVersionContent(BaseModel):
    slug: str
    version: int
    title: str
    content_md: str


class SavedPage(PageRef):
    version: int


class VersionDiff(BaseModel):
    slug: str
    from_version: int
    to_version: int
    diff: str


class TagCount(BaseModel):
    name: str
    page_count: int


class TagList(BaseModel):
    tags: list[TagCount]


class Comment(BaseModel):
    id: int
    parent_id: int | None
    author: str | None
    content: str
    quote: str | None
    created_at: str | None
    resolved: bool
    resolved_by: str | None


class CommentList(BaseModel):
    comments: list[Comment]
    total: int


class ReviewState(BaseModel):
    status: str
    days_left: int
    due_at: str
    reviewed_at: str


class DueReview(PageRef, ReviewState):
    owner: str | None


class DueReviews(BaseModel):
    pages: list[DueReview]


class UploadedMedia(BaseModel):
    filename: str
    url: str
    markdown: str
