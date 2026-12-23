from emojitap import data


def test_load_vocab_names_returns_a_nonempty_popularity_ordered_list() -> None:
    names = data.load_vocab_names()
    assert len(names) > 0
    assert all(isinstance(name, str) for name in names)


def test_load_glyphs_maps_characters_to_names() -> None:
    glyphs = data.load_glyphs()
    assert len(glyphs) > 0
    assert all(isinstance(key, str) and isinstance(value, str) for key, value in glyphs.items())


def test_load_subgroups_maps_names_to_emojibase_subgroups() -> None:
    subgroups = data.load_subgroups()
    assert len(subgroups) > 0
    assert all(isinstance(key, str) and isinstance(value, str) for key, value in subgroups.items())


def test_load_lookalikes_returns_the_reserved_name_list() -> None:
    names = data.load_lookalikes()
    assert "+1" in names
    assert "white_check_mark" in names


def test_load_surface_returns_the_surface_shape() -> None:
    slack = data.load_surface("slack")
    assert slack["name"] == "slack"
    assert slack["slots"] in (1, 2)
    assert set(slack["status"]) == {
        "queued",
        "running",
        "waiting_on_you",
        "waiting_on_others",
        "blocked",
        "stopped",
        "failed",
        "done",
    }


def test_load_surface_for_every_shipped_surface() -> None:
    for name in ["slack", "github", "imessage", "telegram"]:
        surface = data.load_surface(name)
        assert surface["name"] == name
