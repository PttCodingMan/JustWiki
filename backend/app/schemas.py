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


class PageUpdate(BaseModel):
    title: PageTitle | None = None
    content_md: str | None = None
    parent_id: int | None = None
    sort_order: int | None = None
    is_public: bool | None = None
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
    is_guide: bool = False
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


# ── Diagrams ──
class DiagramCreate(BaseModel):
    name: str
    xml_data: str
    page_id: int | None = None


class DiagramUpdate(BaseModel):
    name: str | None = None
    xml_data: str | None = None
    svg_cache: str | None = None
    page_id: int | None = None


class DiagramResponse(BaseModel):
    id: int
    page_id: int | None = None
    name: str
    xml_data: str
    svg_cache: str | None = None
    created_by: int | None = None
    created_at: str | None = None
    updated_at: str | None = None
    sync_key: str | None = None


class DiagramReferencedPage(BaseModel):
    id: int
    slug: str
    title: str
    deleted: bool = False


class DiagramListItem(BaseModel):
    id: int
    name: str
    page_id: int | None = None
    has_svg: bool = False
    created_by: int | None = None
    created_by_name: str | None = None
    created_at: str | None = None
    updated_at: str | None = None
    reference_count: int = 0
    referenced_pages: list[DiagramReferencedPage] = []
