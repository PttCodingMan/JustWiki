from datetime import datetime
from pydantic import BaseModel, Field
from typing import Annotated


# Matches the cap the Markdown import applies (services/md_import.py), so
# every way a page gets a title agrees on how long it may be.
MAX_TITLE_LENGTH = 500
PageTitle = Annotated[str, Field(pattern=r"\S", max_length=MAX_TITLE_LENGTH)]


# ── Auth ──
class LoginRequest(BaseModel):
    username: str
    password: str


class UserResponse(BaseModel):
    id: int
    username: str
    role: str
    display_name: str | None = ""
    email: str | None = ""
    created_at: str | None = None
    # 站台強制這個角色用 MFA 但還沒綁定；前端據此只顯示綁定頁。
    mfa_enrollment_required: bool = False


# ── Pages ──
class PageCreate(BaseModel):
    title: PageTitle
    content_md: str = ""
    parent_id: int | None = None
    sort_order: int = 0
    template_id: int | None = None
    # Same rule as PUT: publishing needs manage on the new page.
    is_public: bool = False
    is_blog: bool = False
    published_at: datetime | None = None


class PageUpdate(BaseModel):
    title: PageTitle | None = None
    content_md: str | None = None
    parent_id: int | None = None
    sort_order: int | None = None
    is_public: bool | None = None
    is_blog: bool | None = None
    # null 清除，回到用建立時間
    published_at: datetime | None = None
    base_version: int | None = None  # for optimistic locking


class PageMoveRequest(BaseModel):
    parent_id: int | None = None
    sort_order: int | None = None


class PageResponse(BaseModel):
    id: int
    slug: str
    title: str
    content_md: str
    parent_id: int | None = None
    sort_order: int = 0
    view_count: int = 0
    version: int = 1
    is_public: bool = False
    is_blog: bool = False
    published_at: str | None = None
    created_by: int | None = None
    author_name: str | None = None
    author_username: str | None = None
    created_at: str | None = None
    updated_at: str | None = None
    effective_permission: str | None = None
    # Periodic review settings/status (services/page_review.py); only
    # populated by GET /api/pages/{slug}. None = review not enabled.
    review: dict | None = None
    # 呼叫者看到的道謝摘要（services/page_thanks.py），只有 GET /api/pages/{slug}
    # 會帶。None 代表訪客，或頁面沒有作者。
    thanks: dict | None = None
    # 只有 GET /api/pages/{slug} 會帶（services/blog.page_details）：post_list 是部落格或它的路徑頁，
    # 會列出底下的文章；blog 只有文章才有：所屬部落格、發布日期、前後篇
    post_list: bool = False
    blog: dict | None = None
    # 只有 GET /api/pages 列表會帶，jw 用它同步標籤
    tags: list[str] | None = None


class PageListResponse(BaseModel):
    pages: list[PageResponse]
    total: int
    page: int
    per_page: int


# ── Templates ──
class TemplateCreate(BaseModel):
    name: str
    description: str = ""
    content_md: str


class TemplateUpdate(BaseModel):
    name: str | None = None
    description: str | None = None
    content_md: str | None = None


class TemplateResponse(BaseModel):
    id: int
    name: str
    description: str
    content_md: str
    created_by: int | None = None
    created_at: str | None = None


# ── Media ──
class MediaResponse(BaseModel):
    id: int
    filename: str
    original_name: str
    filepath: str
    mime_type: str
    size_bytes: int | None = None
    uploaded_by: int | None = None
    uploaded_at: str | None = None
    url: str = ""


class MediaReferencedPage(BaseModel):
    id: int
    slug: str
    title: str


class MediaListItem(BaseModel):
    id: int
    filename: str
    original_name: str
    mime_type: str
    size_bytes: int | None = None
    uploaded_by: int | None = None
    uploaded_by_name: str | None = None
    uploaded_at: str | None = None
    url: str = ""
    reference_count: int = 0
    referenced_pages: list[MediaReferencedPage] = []
