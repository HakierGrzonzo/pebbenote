from logging import getLogger
from typing import Annotated

from taskiq import TaskiqDepends

from pebbenote.cleanup.schemas import CleanupResult
from pebbenote.cleanup.service import CleanupService
from pebbenote.config import settings
from pebbenote.worker import broker

logger = getLogger(__name__)


# Every night at 03:00 UTC, started by the scheduler in worker.py
@broker.task(
    schedule=[{"cron": "0 3 * * *"}],
    retry_on_error=True,
    max_retries=settings.ACTION_MAX_RETRIES,
)
async def cleanup_revisions_task(
    service: Annotated[CleanupService, TaskiqDepends()],
) -> CleanupResult:
    """Deletes old revisions of all users. Running it twice is harmless."""
    result = await service.delete_old_revisions()
    logger.info("Deleted old revisions: %s", result)
    return result
