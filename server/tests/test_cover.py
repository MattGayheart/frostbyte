from frostbyte.cover import frame


def picture(width: int, height: int, art: tuple[int, int, int, int] | None, *, border=(0, 0, 0), top_too=0) -> bytes:
    """A picture of one colour with a lighter box of art at (x, y, w, h).
    top_too paints that many rows at the top of the art in the border colour."""
    out = bytearray()
    for y in range(height):
        for x in range(width):
            inside = art is not None and art[0] <= x < art[0] + art[2] and art[1] + top_too <= y < art[1] + art[3]
            out += bytes((200, (x * 7) % 256, 90)) if inside else bytes(border)
    return bytes(out)


def test_square_art_in_a_wide_black_frame_is_cut_out():
    assert frame(picture(160, 90, (35, 0, 90, 90)), 160, 90) == (35, 0, 90, 90)


def test_a_frame_of_any_plain_colour_on_every_side_is_taken_off():
    pixels = picture(160, 90, (40, 10, 80, 70), border=(16, 24, 40))
    assert frame(pixels, 160, 90) == (40, 10, 80, 70)


def test_a_picture_without_a_frame_is_left_alone():
    assert frame(picture(160, 90, (0, 0, 160, 90)), 160, 90) is None
    assert frame(picture(160, 90, None), 160, 90) is None  # all one colour


def test_art_whose_own_edge_matches_the_frame_keeps_it():
    # The art's top 10 rows are black like the bars: only the bars go.
    pixels = picture(160, 90, (35, 0, 90, 90), top_too=10)
    assert frame(pixels, 160, 90) == (35, 0, 90, 90)


def test_a_speck_in_the_frame_does_not_stop_it():
    pixels = bytearray(picture(160, 90, (35, 0, 90, 90)))
    pixels[(45 * 160 + 3) * 3] = 255  # one bright pixel in the left bar
    assert frame(bytes(pixels), 160, 90) == (35, 0, 90, 90)


def test_pixels_of_the_wrong_size_are_ignored():
    assert frame(b"\0" * 10, 160, 90) is None


def test_yt_dlp_has_frostbyte_trim_the_cover_before_putting_it_in(tmp_path):
    from pathlib import Path

    from frostbyte import plan as plans, ytdlp
    from test_downloads import make_plan, option

    ffmpeg = Path("C:/tools/ffmpeg/ffmpeg.exe")
    plan, items = plans.check(make_plan(), tmp_path)
    command = ytdlp.download_command(Path("yt-dlp.exe"), ffmpeg, plan, items[0])
    run = option(command, "--exec")
    assert run.startswith("before_dl:") and run.endswith(" %(thumbnails.-1.filepath)q")
    assert "--trim-cover" in run and str(ffmpeg) in run
    # Not in "Show the yt-dlp command", without FrostByte's ffmpeg, or with no cover asked for.
    assert "--exec" not in ytdlp.download_command(Path("yt-dlp.exe"), ffmpeg, plan, items[0], for_people=True)
    assert "--exec" not in ytdlp.download_command(Path("yt-dlp.exe"), None, plan, items[0])
    plan, items = plans.check(make_plan(extras={"cover": False}), tmp_path)
    assert "--exec" not in ytdlp.download_command(Path("yt-dlp.exe"), ffmpeg, plan, items[0])


def test_trimming_through_the_command_line_never_stops_the_download(tmp_path, monkeypatch):
    from frostbyte import cover
    from frostbyte.__main__ import main

    asked = []
    monkeypatch.setattr(cover, "trim", lambda ffmpeg, picture: asked.append((ffmpeg, picture)) or False)
    assert main(["--trim-cover", "ffmpeg.exe", str(tmp_path / "Sintel.webp")]) == 0
    assert [p.name for _, p in asked] == ["Sintel.webp"]
    assert main(["--trim-cover", "ffmpeg.exe", "NA"]) == 0  # no cover was saved
    assert main(["--trim-cover"]) == 0
    assert len(asked) == 1
