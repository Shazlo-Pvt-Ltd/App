from django.apps import AppConfig


class CatalogConfig(AppConfig):
    name = "shazlo.catalog"

    def ready(self) -> None:
        from shazlo.catalog import checks  # noqa: F401  (registers the system checks)
