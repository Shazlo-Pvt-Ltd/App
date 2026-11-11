from django.apps import AppConfig


class OrdersConfig(AppConfig):
    name = "shazlo.orders"

    def ready(self) -> None:
        from shazlo.orders import checks  # noqa: F401  (registers the system checks)
