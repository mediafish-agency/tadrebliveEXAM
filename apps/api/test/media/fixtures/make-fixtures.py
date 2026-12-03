# Copied from ECMS Pro apps/api/test/media/fixtures/make-fixtures.py (commit 22554e87), unchanged; the binary fixtures next to it too.
"""Generate the media fixtures (real, decodable files with metadata) for apps/api/test/media: python3 make-fixtures.py <dir> (Pillow)."""
import io, struct, sys, os
from PIL import Image, ImageDraw, ImageCms

out = sys.argv[1]
os.makedirs(out, exist_ok=True)

def picture(w, h, seed=0):
    im = Image.new('RGB', (w, h), (240, 240, 235))
    d = ImageDraw.Draw(im)
    d.ellipse((w * 0.2, h * 0.2, w * 0.8, h * 0.8), fill=(220, 0, 34))
    d.rectangle((0, h * 0.85, w, h), fill=(68, 68, 68))
    d.line((0, 0, w, h), fill=(43, 43, 43), width=max(1, w // 40))
    return im

def exif_with_gps():
    ex = Image.Exif()
    ex[0x010F] = 'ExampleCam'          # Make
    ex[0x0110] = 'Model X'             # Model
    ex[0x0131] = 'Secret Editor 1.0'   # Software
    ex[0x013B] = 'Jane Photographer'   # Artist
    gps = {1: 'N', 2: (30.0, 2.0, 49.0), 3: 'E', 4: (31.0, 14.0, 9.0)}
    ex[0x8825] = gps                    # GPS IFD
    return ex.tobytes()

XMP = (b'<?xpacket begin="\xef\xbb\xbf" id="W5M0MpCehiHzreSzNTczkc9d"?>'
       b'<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
       b'<rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/" dc:creator="Jane Photographer"/></rdf:RDF></x:xmpmeta>'
       b'<?xpacket end="w"?>')
ICC = ImageCms.ImageCmsProfile(ImageCms.createProfile('sRGB')).tobytes()

def seg(marker, payload):
    return bytes([0xFF, marker]) + struct.pack('>H', len(payload) + 2) + payload

def jpeg_with_meta(im, progressive=False, trailing=b''):
    buf = io.BytesIO()
    im.save(buf, 'JPEG', quality=80, exif=exif_with_gps(), icc_profile=ICC, progressive=progressive)
    b = buf.getvalue()
    assert b[:2] == b'\xff\xd8'
    extra = seg(0xE1, b'http://ns.adobe.com/xap/1.0/\x00' + XMP)       # XMP
    extra += seg(0xED, b'Photoshop 3.0\x008BIM\x04\x04\x00\x00\x00\x00\x00\x00')  # IPTC / Photoshop
    extra += seg(0xFE, b'comment: shot at home')                       # COM
    return b[:2] + extra + b[2:] + trailing

def riff_chunk(fourcc, data):
    pad = b'\x00' if len(data) % 2 else b''
    return fourcc + struct.pack('<I', len(data)) + data + pad

def webp_chunks(b):
    assert b[:4] == b'RIFF' and b[8:12] == b'WEBP'
    at, chunks = 12, []
    while at + 8 <= len(b):
        fourcc, size = b[at:at + 4], struct.unpack('<I', b[at + 4:at + 8])[0]
        chunks.append((fourcc, b[at + 8:at + 8 + size]))
        at += 8 + size + (size & 1)
    return chunks

def webp_extended(im, lossless=False):
    """VP8X + ICCP + image chunks (+ ALPH) + EXIF + XMP, built around the bitstream Pillow makes."""
    buf = io.BytesIO()
    im.save(buf, 'WEBP', quality=80, lossless=lossless)
    chunks = [c for c in webp_chunks(buf.getvalue()) if c[0] in (b'VP8 ', b'VP8L', b'ALPH')]
    w, h = im.size
    has_alpha = im.mode == 'RGBA'
    flags = 0x20 | 0x08 | 0x04 | (0x10 if has_alpha else 0)
    vp8x = bytes([flags, 0, 0, 0]) + (w - 1).to_bytes(3, 'little') + (h - 1).to_bytes(3, 'little')
    body = riff_chunk(b'VP8X', vp8x) + riff_chunk(b'ICCP', ICC)
    for fourcc, data in chunks:
        body += riff_chunk(fourcc, data)
    body += riff_chunk(b'EXIF', exif_with_gps()) + riff_chunk(b'XMP ', XMP)
    return b'RIFF' + struct.pack('<I', 4 + len(body)) + b'WEBP' + body

def save(name, data):
    with open(os.path.join(out, name), 'wb') as f:
        f.write(data)
    print(name, len(data))

save('exif-gps.jpg', jpeg_with_meta(picture(64, 48)))
save('progressive-exif.jpg', jpeg_with_meta(picture(80, 60), progressive=True))
save('trailing-zip.jpg', jpeg_with_meta(picture(32, 24), trailing=b'PK\x03\x04hidden-archive-bytes'))
save('meta.webp', webp_extended(picture(64, 48)))
rgba = picture(40, 30).convert('RGBA')
rgba.putpixel((0, 0), (0, 0, 0, 0))
save('alpha-meta.webp', webp_extended(rgba))
save('lossless-meta.webp', webp_extended(picture(40, 30), lossless=True))
# animated WebP (refused)
frames = [picture(32, 24), picture(32, 24).transpose(Image.FLIP_LEFT_RIGHT)]
buf = io.BytesIO(); frames[0].save(buf, 'WEBP', save_all=True, append_images=frames[1:], duration=100, loop=0); save('anim.webp', buf.getvalue())
# a plain OG image (1200x630) and a YouTube-like poster (480x360), with EXIF
buf = io.BytesIO(); picture(1200, 630).save(buf, 'JPEG', quality=60, exif=exif_with_gps()); save('og-1200x630.jpg', buf.getvalue())
buf = io.BytesIO(); picture(480, 360).save(buf, 'JPEG', quality=60); save('hqdefault.jpg', buf.getvalue())
