import sys
import json

try:
    from PIL import Image, ImageOps, ImageFilter
except Exception as exc:  # pragma: no cover
    print(json.dumps({"ok": False, "error": "Pillow not available: %s" % exc}))
    sys.exit(1)


def out(payload):
    print(json.dumps(payload, ensure_ascii=False))


def open_rgb(path):
    image = Image.open(path)
    image.load()
    return ImageOps.exif_transpose(image).convert("RGB")


def main():
    if len(sys.argv) < 3:
        out({"ok": False, "error": "usage: image_tool.py <inspect|prepare|cover|cover_poster> <src> [args]"})
        return
    cmd = sys.argv[1]
    src = sys.argv[2]
    if cmd == "inspect":
        image = Image.open(src)
        image.load()
        out({"ok": True, "width": image.width, "height": image.height, "format": image.format})
        return
    if cmd == "prepare":
        dst = sys.argv[3]
        max_width = int(sys.argv[4]) if len(sys.argv) > 4 else 1200
        image = open_rgb(src)
        if image.width > max_width:
            height = max(1, round(image.height * max_width / image.width))
            image = image.resize((max_width, height), Image.LANCZOS)
        image.save(dst, "JPEG", quality=88, optimize=True)
        out({"ok": True, "width": image.width, "height": image.height})
        return
    if cmd == "cover":
        dst = sys.argv[3]
        width = int(sys.argv[4]) if len(sys.argv) > 4 else 900
        height = int(sys.argv[5]) if len(sys.argv) > 5 else 383
        image = open_rgb(src)
        image = ImageOps.fit(image, (width, height), Image.LANCZOS, centering=(0.5, 0.4))
        image.save(dst, "JPEG", quality=90, optimize=True)
        out({"ok": True, "width": image.width, "height": image.height})
        return
    if cmd == "cover_poster":
        dst = sys.argv[3]
        width = int(sys.argv[4]) if len(sys.argv) > 4 else 900
        height = int(sys.argv[5]) if len(sys.argv) > 5 else 383
        image = open_rgb(src)
        background = ImageOps.fit(image, (width, height), Image.LANCZOS)
        background = background.filter(ImageFilter.GaussianBlur(24))
        shade = Image.new("RGB", (width, height), (18, 18, 18))
        background = Image.blend(background, shade, 0.42)
        inner_height = height - 36
        inner_width = max(1, round(image.width * inner_height / image.height))
        if inner_width > width - 36:
            inner_width = width - 36
            inner_height = max(1, round(image.height * inner_width / image.width))
        foreground = image.resize((inner_width, inner_height), Image.LANCZOS)
        background.paste(foreground, ((width - inner_width) // 2, (height - inner_height) // 2))
        background.save(dst, "JPEG", quality=90, optimize=True)
        out({"ok": True, "width": background.width, "height": background.height})
        return
    out({"ok": False, "error": "unknown command: %s" % cmd})


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        out({"ok": False, "error": str(exc)})
        sys.exit(1)
