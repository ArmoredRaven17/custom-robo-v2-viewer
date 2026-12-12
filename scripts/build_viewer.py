r"""Copy the V2 converter's output into docs/data/ for the viewer.

    python scripts\build_viewer.py            # from F:\Custom Robo Extract\conv_n64v2 (or CR_CONV_N64V2)

index.json, models/*.glb, tex/*.png, motions/*.json and fx/*.json are copied. docs/data is game-derived, gitignored and rebuilt from scratch on
every run. index.json gets a "build" stamp so the page refetches the models after a rebuild.
"""
import json
import os
import shutil
import time

SRC = os.environ.get("CR_CONV_N64V2", r"F:\Custom Robo Extract\conv_n64v2")
DST = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "docs", "data")


def main():
    with open(os.path.join(SRC, "index.json"), encoding="utf-8") as f:
        index = json.load(f)
    if os.path.isdir(DST):
        shutil.rmtree(DST)
    os.makedirs(DST)
    n = 0
    for sub in ("models", "tex", "motions", "fx"):
        shutil.copytree(os.path.join(SRC, sub), os.path.join(DST, sub))
        n += len(os.listdir(os.path.join(DST, sub)))
    index["build"] = int(time.time())
    with open(os.path.join(DST, "index.json"), "w", encoding="utf-8") as f:
        json.dump(index, f, ensure_ascii=False, separators=(",", ":"))
    print("copied %d files to %s" % (n, DST))


if __name__ == "__main__":
    main()
