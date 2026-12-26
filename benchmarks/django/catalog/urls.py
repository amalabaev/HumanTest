from django.conf import settings
from django.urls import path

from .views import Directory, NewVenue, inline_directory

if settings.PRESENTATION == "inline":
    urlpatterns = [path("ateliers/", inline_directory, name="directory")]
else:
    french = settings.LANGUAGE_CODE == "fr"
    base = "lieux/" if french else "venues/"
    urlpatterns = [
        path(base, Directory.as_view(), name="directory"),
        path(base + ("nouveau/" if french else "new/"), NewVenue.as_view(), name="new"),
    ]
