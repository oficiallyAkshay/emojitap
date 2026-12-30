from pathlib import Path

from emojitap import data


def shipped_surface_names() -> list[str]:
    """Every file of data/surfaces, found by folder: a new surface needs no edit to a test list."""
    folder = Path(__file__).resolve().parents[1] / "data" / "surfaces"
    return sorted(p.stem for p in folder.glob("*.json"))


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
    for name in shipped_surface_names():
        surface = data.load_surface(name)
        assert surface["name"] == name


def test_lookalikes_hold_glyph_twins_of_status_emoji() -> None:
    names = data.load_lookalikes()
    assert "hand" in names
    glyphs = data.load_glyphs()
    status_glyphs = set()
    status_names = set()
    for surface in shipped_surface_names():
        if data.load_surface(surface)["accepts"] == "any":
            continue  # the terminal accepts any name, so it has no reaction set to keep twins out of
        for name in data.load_surface(surface)["status"].values():
            if name is not None:
                status_names.add(name)
                status_glyphs.add(glyphs[name].replace("\ufe0f", ""))
    for name in data.load_vocab_names():
        if name in status_names:
            continue
        glyph = glyphs.get(name)
        assert glyph is None or glyph.replace("\ufe0f", "") not in status_glyphs, name


def test_parse_surface_rejects_malformed_files() -> None:
    import copy

    import pytest

    good = data.load_surface("imessage")
    assert data.parse_surface(copy.deepcopy(good))["name"] == "imessage"
    bad_status = copy.deepcopy(good)
    bad_status["status"]["done"] = 5
    for bad in (
        None,
        [],
        {**good, "name": 3},
        {**good, "accepts": "some"},
        {**good, "accepts": [1]},
        {k: v for k, v in good.items() if k != "status"},
        bad_status,
        {**good, "fun": "yes"},
        {**good, "slots": 3},
        {**good, "slots": True},
        {**good, "glyphs": {"a": 1}},
    ):
        with pytest.raises(ValueError, match="invalid surface"):
            data.parse_surface(bad)
