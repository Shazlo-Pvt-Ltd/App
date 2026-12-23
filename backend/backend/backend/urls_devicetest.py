"""URLs for the device-test server (backend.settings_devicetest): the real API plus /devicetest/."""
from django.urls import path

from . import devicetest
from .urls import urlpatterns as api_urlpatterns

urlpatterns = [
    path('devicetest/health', devicetest.health_view),
    path('devicetest/reseed', devicetest.reseed_view),
    path('devicetest/images/<slug:slug>.jpg', devicetest.image_view),
    # Ahead of the API's own route, which it calls for anything but seed images.
    path('v1/items/getimage', devicetest.getimage_view),
    *api_urlpatterns,
]
