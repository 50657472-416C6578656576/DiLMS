from django.core.files.storage import default_storage
from django.db import transaction

from .accounts import accounts, lessons, materials
from .history import billing, classroom, library, progress, residuals
from .media import transfer_media
from .models import MigrationRun
from .snapshot import IMPORTER, Row, Snapshot, ensure
from .store import Store, require_empty, reset_sequences, target_digest
from .verify import verify
from .vocabulary import vocabulary
from .work import practice


def reconcile(source: Snapshot, run: MigrationRun) -> Row:
    ensure(run.run_id == source.run and run.source_digest == source.signature, "different_snapshot")
    ensure(run.importer == IMPORTER and run.target_digest == target_digest(), "target_changed")
    report = verify(source)
    ensure(run.report == report, "report_mismatch")
    return report


def transfer(source: Snapshot, *, verify_only: bool = False) -> Row:
    store = Store(source)
    try:
        with transaction.atomic():
            run = MigrationRun.objects.select_for_update().filter(pk=1).first()
            if run:
                return reconcile(source, run)
            ensure(not verify_only, "not_imported")
            require_empty()
            run = MigrationRun.objects.create(
                run_id=source.run,
                source_digest=source.signature,
                importer=IMPORTER,
                cutoff=source.cutoff,
                target_digest="",
            )
            for stage in (
                accounts,
                materials,
                lessons,
                practice,
                vocabulary,
                progress,
                classroom,
                billing,
                library,
                residuals,
                transfer_media,
            ):
                stage(store)
            reset_sequences()
            report = verify(source)
            run.report = report
            run.target_digest = target_digest()
            run.save(update_fields=["report", "target_digest"])
            return report
    except Exception:
        for key in store.created_files:
            default_storage.delete(key)
        raise
