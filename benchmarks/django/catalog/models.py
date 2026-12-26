from django.db import models


class Venue(models.Model):
    name = models.CharField(max_length=150)
    city = models.CharField(max_length=100)

    class Meta:
        ordering = ["-pk"]
