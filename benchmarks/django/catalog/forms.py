from django import forms
from django.conf import settings

from .models import Venue


class VenueForm(forms.ModelForm):
    class Meta:
        model = Venue
        fields = ("name", "city")
        labels = (
            {"name": "Nom du lieu", "city": "Ville"}
            if settings.LANGUAGE_CODE == "fr"
            else {"name": "Venue name", "city": "City"}
        )
