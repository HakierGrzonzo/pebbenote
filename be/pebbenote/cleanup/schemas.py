from pydantic import BaseModel


class CleanupResult(BaseModel):
    """How many rows the cleanup deleted"""

    note_revisions: int
    instruction_revisions: int
    deleted_note_revisions: int
