#!/usr/bin/env python3
"""Download the pinned library versions into web/vendor/.

Standard library only. Run once, then commit web/vendor/.
    python tools/fetch_vendor.py

Source: the npm registry tarballs (no npm needed).
The script checks SHA-256 of each file against the committed copy.
A mismatch gives a warning (it does not stop), so you can see a changed
upstream file.
"""
import hashlib
import io
import sys
import tarfile
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
VENDOR = ROOT / "web" / "vendor"

# (package, version, [(path in tarball, path under web/vendor, sha256 or None)])
PINS = [
    ("three", "0.187.0", [
        ("package/build/three.module.js", "three/three.module.js",
         "104f56145899722094556490d787aae0617cc2fc3382f31df02d724ea1aee341"),
        ("package/build/three.core.js", "three/three.core.js",
         "613e370f76638fdef83926642bf256dc9615684922de1ce1f63a8583e5d78578"),
        ("package/examples/jsm/controls/OrbitControls.js", "three/addons/controls/OrbitControls.js",
         "e7fca2fe9e7670a828af9b28084669a5909445b7f36f1f26cee9bf8f2961c32c"),
        ("package/examples/jsm/lines/LineSegments2.js", "three/addons/lines/LineSegments2.js",
         "fcbc20f576e88343cea12131f49b7003d7ab44ede422fcb694e567456022f7a0"),
        ("package/examples/jsm/lines/LineSegmentsGeometry.js", "three/addons/lines/LineSegmentsGeometry.js",
         "471f0a954a0c9c59d3d151392f424142a9164a722802f63b371971378a84a1b1"),
        ("package/examples/jsm/lines/LineMaterial.js", "three/addons/lines/LineMaterial.js",
         "5f4ba22891c54d50a51e8bab6c648399e919e6832c0d03060fbe1ec7c771a93f"),
        ("package/LICENSE", "three/LICENSE", None),
    ]),
    ("occt-import-js", "0.0.23", [
        ("package/dist/occt-import-js.js", "occt/occt-import-js.js",
         "8b090be386bc8ffba32222aa19f38742ae8ed35707819beb7f8ab4938a28c97a"),
        ("package/dist/occt-import-js.wasm", "occt/occt-import-js.wasm",
         "33391fc9d94ea5c869a6718488bf0a9a464222bac9bdc764dfe1690cef281952"),
        ("package/dist/license.occt-import-js.txt", "occt/license.occt-import-js.txt", None),
        ("package/dist/license.occt.txt", "occt/license.occt.txt", None),
    ]),
    ("jszip", "3.10.1", [
        ("package/dist/jszip.min.js", "jszip/jszip.min.js",
         "acc7e41455a80765b5fd9c7ee1b8078a6d160bbbca455aeae854de65c947d59e"),
        ("package/LICENSE.markdown", "jszip/LICENSE.markdown", None),
    ]),
]

REGISTRY = "https://registry.npmjs.org"


def tarball_url(name, version):
    base = name.split("/")[-1]
    return "%s/%s/-/%s-%s.tgz" % (REGISTRY, name, base, version)


def main():
    ok = True
    for name, version, files in PINS:
        url = tarball_url(name, version)
        print("Download", url)
        with urllib.request.urlopen(url, timeout=120) as r:
            data = r.read()
        with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as tar:
            for src, dst, sha in files:
                try:
                    member = tar.getmember(src)
                except KeyError:
                    print("  MISSING in tarball:", src)
                    ok = False
                    continue
                blob = tar.extractfile(member).read()
                out = VENDOR / dst
                out.parent.mkdir(parents=True, exist_ok=True)
                out.write_bytes(blob)
                digest = hashlib.sha256(blob).hexdigest()
                note = ""
                if sha and digest != sha:
                    note = "  (WARNING: hash differs from the committed pin)"
                print("  %-45s %8d bytes%s" % (dst, len(blob), note))
    print("Done." if ok else "Done with errors.")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
