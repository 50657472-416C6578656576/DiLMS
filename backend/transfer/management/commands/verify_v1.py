from ...commands import TransferCommand


class Command(TransferCommand):
    help = "Reconcile source coverage, histories, balances, target rows and object bytes"
    verify_only = True
