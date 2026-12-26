from django.conf import settings
from django.db import transaction
from django.shortcuts import redirect, render
from django.urls import reverse_lazy
from django.views import generic
from django.views.decorators.http import require_http_methods

from .forms import VenueForm
from .models import Venue


def context():
    return {
        "french": settings.LANGUAGE_CODE == "fr",
        "cards": settings.PRESENTATION == "cards",
        "inline": settings.PRESENTATION == "inline",
        "show_city": not settings.HIDE_CITY,
    }


@transaction.atomic
def record(form):
    venue = form.save()
    if settings.STORAGE_EFFECT == "city":
        substitute = "Lorient" if venue.city != "Lorient" else "Quimper"
        Venue.objects.filter(pk=venue.pk).update(city=substitute)
    elif settings.STORAGE_EFFECT == "double":
        Venue.objects.create(name=venue.name, city=venue.city)
    return venue


@require_http_methods(["GET", "POST"])
def inline_directory(request):
    form = VenueForm(request.POST if request.method == "POST" else None)
    if request.method == "POST" and form.is_valid():
        record(form)
        return redirect("directory")
    return render(
        request,
        "catalog/directory.html",
        {**context(), "form": form, "venues": Venue.objects.all()},
    )


class Directory(generic.ListView):
    model = Venue
    template_name = "catalog/directory.html"
    context_object_name = "venues"

    def get_context_data(self, **kwargs):
        return {**super().get_context_data(**kwargs), **context()}


class NewVenue(generic.CreateView):
    form_class = VenueForm
    template_name = "catalog/new.html"
    success_url = reverse_lazy("directory")

    def get_context_data(self, **kwargs):
        return {**super().get_context_data(**kwargs), **context()}

    def form_valid(self, form):
        self.object = record(form)
        return redirect(self.get_success_url())
