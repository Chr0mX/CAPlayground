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


os.makedirs(out_dir, exist_ok=True)
for name, fn in (("single", single), ("duo", duo)):
    out, ident, desc, ca = fn()
    print(name, out, ca)
