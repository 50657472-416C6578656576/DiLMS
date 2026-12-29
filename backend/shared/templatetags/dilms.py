from django.template import Library

from shared.language import translate

register = Library()
register.filter("ui", translate)
