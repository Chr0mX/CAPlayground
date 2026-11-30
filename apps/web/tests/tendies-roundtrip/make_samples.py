"""Builds sample .tendies with tendies_kit (iceorange-dev/tendies-wallpaper-skill): one single-square
ParameterizedCA wallpaper and one iPhone Duo per-screen wallpaper. Usage: make_samples.py KIT_DIR OUT_DIR"""
import os
import sys

kit_dir, out_dir = sys.argv[1], sys.argv[2]
sys.path.insert(0, kit_dir)
os.chdir(kit_dir)
from PIL import Image  # noqa: E402
import tendies_kit as tk  # noqa: E402


def img(color, size=(120, 160)):
    return Image.new("RGBA", size, color)


def scene():
    tk.ASSETS.clear()
    tk.Layer._ids.clear()
    tk.asset("sky.png", img((20, 30, 60, 255), (300, 300)))
    tk.asset("girl.png", img((230, 200, 210, 255)))
    tk.asset("mote.png", img((255, 255, 255, 200), (16, 16)))
    bg = tk.group("BACKGROUND")
    sky = tk.image_layer("Sky", "sky.png", w=tk.S)
    sky.parallax = 18
    sky.state("opacity", 1.0, 0.8, 0.3)
    dust = tk.group("Dust", kind="CAEmitterLayer", w=400, h=400)
    dust.emitter = dict(size=(400, 400), mode="volume", render="additive", cells=[dict(
        name="Mote", birthRate=4, lifetime=6, lifetimeRange=2, velocity=12, velocityRange=6, scale=0.4,
        scaleRange=0.2, alphaSpeed=-0.1, spinRange=1, color=(1, 1, 1), alpha=0.8, img="mote.png")])
    bg.add(sky, dust)
    fl = tk.group("FLOATING")
    girl = tk.image_layer("Girl", "girl.png", h=420, y=300)
    girl.parallax = 30
    girl.state("position.y", 300, 260, 120)
    halo = tk.image_layer("Halo", "mote.png", w=60, y=520, opacity=0.6)
    halo.animate("opacity", [0.2, 0.9], 3.0, key_times=[0, 1])
    fl.add(girl, halo)
    return bg, fl


def single():
    bg, fl = scene()
    root = tk.group("Root").add(bg, fl)
    caml = tk.build_caml(root, allow_loops=True)
    return tk.package(caml, os.path.join(out_dir, "single.tendies"), os.path.join(out_dir, "build-single"))


def duo():
    bg, fl = scene()
    frames = {"cover": (2.2, 0.0), "inner_portrait": (3.0, 0.0), "inner_landscape": (2.4, -40.0)}
    screens, _ = tk.duo_screens((bg, fl), frames)
    caml = tk.duo_caml(screens, allow_loops=True)
    return tk.package(caml, os.path.join(out_dir, "duo.tendies"), os.path.join(out_dir, "build-duo"))


def layered():
    """A LayeredAnimation package like Apple's WWDC22 template, but with bundle folders named A/B/C so that only
    Wallpaper.plist can say which is Background, Floating and Foreground. Foreground has real layers."""
    import io
    import plistlib
    import zipfile
    from PIL import Image as Img

    def png(color, size):
        b = io.BytesIO()
        Img.new("RGBA", size, color).save(b, "PNG")
        return b.getvalue()

    def caml(layers):
        return ('<?xml version="1.0" encoding="UTF-8"?>\n<caml xmlns="http://www.apple.com/CoreAnimation/1.0">\n'
                '  <CALayer bounds="0 0 390 844" position="195 422" geometryFlipped="1" name="Root Layer">\n'
                '    <sublayers>\n' + layers + '    </sublayers>\n  </CALayer>\n</caml>\n')

    def img_layer(name, src, x, y, w, h, extra=""):
        return (f'      <CALayer id="{name.lower()}" name="{name}" bounds="0 0 {w} {h}" position="{x} {y}" opacity="1" zPosition="0">\n'
                f'        <contents><CGImage src="assets/{src}"/></contents>\n{extra}      </CALayer>\n')

    blink = ('        <animations>\n          <animation key="animation-0" type="CAKeyframeAnimation" keyPath="opacity" '
             'autoreverses="1" beginTime="1e-100" duration="2" repeatCount="inf" calculationMode="linear">\n'
             '            <values><real value="0.2"/><real value="1"/></values>\n          </animation>\n        </animations>\n')
    index = ('<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" '
             '"http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n<dict>\n  <key>rootDocument</key>\n'
             '  <string>main.caml</string>\n</dict>\n</plist>')
    root = "descriptors/96C2A660-0000-4000-8000-000000000001/versions/1/contents/7400.WWDC_2022-390w-844h@3x~iphone.wallpaper"
    bundles = {
        "A.ca": caml(img_layer("Sky", "sky.png", 195, 422, 390, 844)),
        "B.ca": caml(img_layer("Girl", "girl.png", 195, 300, 200, 400)),
        "C.ca": caml(img_layer("Frame_001", "frame1.png", 195, 422, 390, 844, blink)
                     + img_layer("Frame_002", "frame2.png", 195, 422, 390, 844)),
    }
    assets = {"A.ca": {"sky.png": png((20, 30, 60, 255), (39, 84))},
              "B.ca": {"girl.png": png((230, 200, 210, 255), (20, 40))},
              "C.ca": {"frame1.png": png((255, 255, 255, 80), (39, 84)), "frame2.png": png((255, 0, 0, 80), (39, 84))}}
    plist = {"assets": {"lockAndHome": {"default": {
        "backgroundAnimationFileName": "A.ca", "floatingAnimationFileNameKey": "B.ca",
        "foregroundAnimationFileName": "C.ca", "identifier": 7400, "name": "WWDC 2022", "type": "LayeredAnimation"}}},
        "family": "WWDC22", "identifier": 7400, "version": 1, "name": "WWDC 2022"}
    out = os.path.join(out_dir, "layered.tendies")
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr(f"{root}/Wallpaper.plist", plistlib.dumps(plist, fmt=plistlib.FMT_BINARY))
        z.writestr("descriptors/96C2A660-0000-4000-8000-000000000001/providerInfo.plist",
                   plistlib.dumps({"x": 1}, fmt=plistlib.FMT_BINARY))
        for name, text in bundles.items():
            z.writestr(f"{root}/{name}/main.caml", text)
            z.writestr(f"{root}/{name}/index.xml", index)
            for a, data in assets[name].items():
                z.writestr(f"{root}/{name}/assets/{a}", data)
    return out, 7400, "layered", "A/B/C"


os.makedirs(out_dir, exist_ok=True)
for name, fn in (("single", single), ("duo", duo), ("layered", layered)):
    out, ident, desc, ca = fn()
    print(name, out, ca)
