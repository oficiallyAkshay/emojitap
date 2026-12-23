import emojitap


def test_version():
    assert emojitap.__version__.count(".") == 2
