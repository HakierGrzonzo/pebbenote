from datetime import datetime

from pydantic import BaseModel


class ShareLinkModel(BaseModel):
    # Relative to the URL the client reaches the backend at
    path: str
    expires_at: datetime
