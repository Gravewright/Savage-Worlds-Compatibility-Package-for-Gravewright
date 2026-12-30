"""The host window around a part of this system: its title and its close control."""


def window_of(part):
    return part.locator('xpath=ancestor-or-self::*[contains(concat(" ",@class," ")," gw-module-window ")]')


def title_of(part):
    return window_of(part).locator('> header strong')


def close_control(part):
    return window_of(part).locator('> header [data-close]')


def titled(page, title):
    """The content of the window with this exact title."""
    header = page.locator('.gw-module-window > header').filter(has=page.get_by_text(title, exact=True))
    return header.locator('xpath=..').locator('.gws-modal')
