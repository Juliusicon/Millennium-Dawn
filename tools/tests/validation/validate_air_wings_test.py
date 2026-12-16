"""Tests for `validate_air_wings.py` (merging interchangeable starting wings)."""

import validate_air_wings as V


def _wing(
    kind="small_plane_airframe_2", amount=20, owner="SOV", variant="Su-27", xp=0.4
):
    lines = [
        f'\t\t{kind} = {{ owner = "{owner}" amount = {amount} version_name = "{variant}" }}',
        f'\t\tname = "wing {amount}"',
    ]
    if xp is not None:
        lines.append(f"\t\tstart_experience_factor = {xp}")
    return lines


def _text(*provinces):
    body = []
    for province, wings in provinces:
        body.append(f"\t{province} = {{ #base")
        for wing in wings:
            body.extend(wing)
        body.append("\t}")
    return "\n".join(["air_wings = {", *body, "}", ""])


def _merge(text):
    lines = V.split_lines(text)
    merged = V.merge_lines(lines, V.parse_wings(lines))
    return V.parse_wings(merged), "\n".join(merged)


def _amounts(wings):
    return [w.amount for w in wings]


def test_two_equal_wings_become_one():
    wings, text = _merge(_text(("1", [_wing(amount=10), _wing(amount=14)])))
    assert _amounts(wings) == [24]
    assert 'name = "wing 10"' in text
    assert 'name = "wing 14"' not in text


def test_different_experience_variant_owner_province_type_stay_apart():
    text = _text(
        (
            "1",
            [_wing(xp=0.4), _wing(xp=0.5), _wing(variant="Su-30"), _wing(owner="UKR")],
        ),
        ("2", [_wing()]),
        ("3", [_wing(kind="small_plane_cas_airframe_2"), _wing()]),
    )
    wings, _ = _merge(text)
    assert len(wings) == 7


def test_carrier_wings_are_never_merged():
    wings, _ = _merge(_text(("1", [_wing(kind="cv_fighter", amount=12)] * 2)))
    assert _amounts(wings) == [12, 12]


def test_cap_of_100():
    wings, _ = _merge(
        _text(("1", [_wing(amount=70), _wing(amount=80), _wing(amount=70)]))
    )
    assert _amounts(wings) == [100, 100, 20]


def test_missing_experience_is_its_own_key():
    text = _text(("1", [_wing(xp=None), _wing(xp=0.4), _wing(xp=None)]))
    wings, merged = _merge(text)
    assert sorted(_amounts(wings)) == [20, 40]
    assert merged.count("start_experience_factor") == 1


def test_totals_stay_equal():
    text = _text(("1", [_wing(amount=a) for a in (30, 90, 45, 7)]))
    before = V.totals(V.parse_wings(V.split_lines(text)))
    after = V.totals(_merge(text)[0])
    assert before == after


def test_oversize_wing_is_an_error_but_not_merged(tmp_path):
    units = tmp_path / "history" / "units"
    units.mkdir(parents=True)
    path = units / "AAA_2000_bba.txt"
    path.write_text(
        _text(("1", [_wing(amount=121), _wing(amount=5)])), encoding="utf-8"
    )
    before = path.read_bytes()
    v = V.Validator(str(tmp_path), fix=True, fix_tags="AAA")
    v.run_validations()
    assert [i.category for i in v._issues] == ["wing-too-large"]
    assert path.read_bytes() == before


def test_fix_rewrites_only_chosen_tags(tmp_path):
    units = tmp_path / "history" / "units"
    units.mkdir(parents=True)
    text = _text(("1", [_wing(amount=10), _wing(amount=14)]))
    (units / "AAA_2000_bba.txt").write_text(text, encoding="utf-8", newline="")
    (units / "BBB_2000_bba.txt").write_text(text, encoding="utf-8", newline="")
    v = V.Validator(str(tmp_path), fix=True, fix_tags="AAA")
    v.run_validations()
    assert v._issues == []
    assert (units / "BBB_2000_bba.txt").read_text(encoding="utf-8") == text
    merged = (units / "AAA_2000_bba.txt").read_text(encoding="utf-8")
    assert len(V.parse_wings(V.split_lines(merged))) == 1


def test_fix_without_tags_is_an_error(tmp_path):
    (tmp_path / "history" / "units").mkdir(parents=True)
    v = V.Validator(str(tmp_path), fix=True)
    v.run_validations()
    assert [i.category for i in v._issues] == ["fix"]
