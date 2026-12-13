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
