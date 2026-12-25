#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Build and validate TerraMaster TOS 7 single-package .deb archives for Mopai WeChat Formatter (mopai).

Produces standard Debian binary packages (`!<arch>` AR format with `debian-binary`,
`control.tar.gz`, and `data.tar.gz`) for `x86_64` (`amd64`) and `aarch64` (`arm64`)
with deterministic root:root ownership, exact POSIX file modes, LF line endings,
a bundled static Go binary, the prebuilt Vite front-end under `site/`, and
validation against TOS 7 Chapter 16 standards.
"""

import argparse
import configparser
import gzip
import hashlib
import io
import json
import os
import pathlib
import re
import sys
import tarfile
import time
import xml.etree.ElementTree as ET

APPID = "mopai"

FULL_26_LANGS = [
    "zh-cn", "zh-hk", "en-us", "ko-kr", "ja-jp", "de-de", "fr-fr",
    "it-it", "es-es", "hu-hu", "pl-pl", "tr-tr", "ru-ru", "pt-pt",
    "cs-cz", "da-dk", "nl-nl", "nb-no", "sv-se", "el-gr", "ro-ro",
    "th-th", "vi-vn", "id-id", "ar-sa", "he-il",
]

TEXT_EXTENSIONS = {
    ".sh", ".ini", ".lang", ".service", ".env", ".conf",
    ".html", ".htm", ".css", ".js", ".mjs", ".json", ".md", ".txt", ".svg",
}

DPKG_ARCH = {"x86_64": "amd64", "aarch64": "arm64"}
ELF_MACHINE = {"x86_64": 62, "aarch64": 183}


def normalize_lf_no_bom(raw: bytes) -> bytes:
    if raw.startswith(b"\xef\xbb\xbf"):
        raw = raw[3:]
    return raw.replace(b"\r\n", b"\n").replace(b"\r", b"\n")


def add_tar_dir(tf: tarfile.TarFile, arcname: str, mtime: int, mode: int = 0o755) -> None:
    ti = tarfile.TarInfo(name=arcname.rstrip("/") + "/")
    ti.type = tarfile.DIRTYPE
    ti.mode = mode
    ti.uid = 0
    ti.gid = 0
    ti.uname = "root"
    ti.gname = "root"
    ti.mtime = mtime
    tf.addfile(ti)


def add_tar_bytes(tf: tarfile.TarFile, arcname: str, data: bytes, mode: int, mtime: int) -> None:
    ti = tarfile.TarInfo(name=arcname)
    ti.type = tarfile.REGTYPE
    ti.size = len(data)
    ti.mode = mode
    ti.uid = 0
    ti.gid = 0
    ti.uname = "root"
    ti.gname = "root"
    ti.mtime = mtime
    tf.addfile(ti, io.BytesIO(data))


def build_tar_gz(entries, mtime: int, compresslevel: int = 6) -> bytes:
    """Create a deterministic gzip-compressed GNU tar archive.

    payload meanings:
      - None: directory entry
      - bytes: regular file
    """
    raw_tar = io.BytesIO()
    with tarfile.open(fileobj=raw_tar, mode="w", format=tarfile.GNU_FORMAT) as tf:
        seen_dirs: set[str] = set()
        for arcname, payload, mode in entries:
            if payload is None:
                dkey = arcname.rstrip("/")
                if dkey not in seen_dirs:
                    seen_dirs.add(dkey)
                    add_tar_dir(tf, dkey, mtime, mode)
            else:
                parent_parts = arcname.split("/")[:-1]
                for i in range(1, len(parent_parts) + 1):
                    dkey = "/".join(parent_parts[:i])
                    if dkey and dkey not in seen_dirs:
                        seen_dirs.add(dkey)
                        add_tar_dir(tf, dkey, mtime)
                add_tar_bytes(tf, arcname, payload, mode, mtime)

    gz_buf = io.BytesIO()
    with gzip.GzipFile(filename="", mode="wb", fileobj=gz_buf, compresslevel=compresslevel, mtime=mtime) as gz:
        gz.write(raw_tar.getvalue())
    return gz_buf.getvalue()


def build_webui_bz2(webui_dir: pathlib.Path, mtime: int) -> bytes:
    """Create deterministic bzip2-compressed tar archive webui.bz2 required by TOSAppSelfTestingTool [F22]."""
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w:bz2") as tf:
        add_tar_dir(tf, ".", mtime)
        for p in sorted(webui_dir.rglob("*")):
            if p.is_dir():
                continue
            rel = "./" + p.relative_to(webui_dir).as_posix()
            raw = normalize_lf_no_bom(p.read_bytes()) if p.suffix.lower() in TEXT_EXTENSIONS else p.read_bytes()
            add_tar_bytes(tf, rel, raw, 0o644, mtime)
    return buf.getvalue()


def pack_ar_archive(members, mtime: int) -> bytes:
    """Assemble a standard Debian AR archive (`!<arch>\\n`)."""
    out = io.BytesIO()
    out.write(b"!<arch>\n")
    for name, data, mode in members:
        mode_oct = f"{mode:o}"
        header = (
            f"{name:<16}"
            f"{mtime:<12}"
            f"{0:<6}"
            f"{0:<6}"
            f"{mode_oct:<8}"
            f"{len(data):<10}"
            "`\n"
        ).encode("ascii")
        assert len(header) == 60, f"Invalid AR header size: {len(header)}"
        out.write(header)
        out.write(data)
        if len(data) % 2 == 1:
            out.write(b"\n")
    return out.getvalue()


def parse_ar(data: bytes) -> dict:
    if not data.startswith(b"!<arch>\n"):
        raise ValueError("Not a valid Debian AR archive")
    pos = 8
    out: dict = {}
    while pos + 60 <= len(data):
        hdr = data[pos : pos + 60].decode("ascii")
        name = hdr[:16].strip().rstrip("/")
        size = int(hdr[48:58].strip())
        pos += 60
        out[name] = data[pos : pos + size]
        pos += size + (size % 2)
    return out


def build_platform_deb(
    repo_root: pathlib.Path,
    tos_dir: pathlib.Path,
    go_bin: pathlib.Path,
    site_dir: pathlib.Path,
    out_dir: pathlib.Path,
    platform_name: str,
) -> pathlib.Path:
    dpkg_arch = DPKG_ARCH[platform_name]
    mtime = int(time.time())

    # 1. Load & customize config.ini for target platform
    cfg_raw = json.loads((tos_dir / "config.ini").read_text(encoding="utf-8"))
    cfg_raw["platform"] = platform_name
    cfg_bytes = (json.dumps(cfg_raw, indent=2, ensure_ascii=False) + "\n").encode("utf-8")
    version = cfg_raw["version"]

    # 2. Assemble data.tar.gz entries (prefixed with ./ per dpkg-deb convention)
    base = f"./usr/local/{APPID}"
    data_entries = [
        (".", None, 0o755),
        ("./usr", None, 0o755),
        ("./usr/local", None, 0o755),
        (base, None, 0o755),
        (f"{base}/data", None, 0o700),
        (f"{base}/logs", None, 0o750),
    ]

    def read_text(path: pathlib.Path) -> bytes:
        return normalize_lf_no_bom(path.read_bytes())

    # Core TOS metadata & runtime configs
    data_entries.append((f"{base}/config.ini", cfg_bytes, 0o644))
    data_entries.append((f"{base}/{APPID}.lang", read_text(tos_dir / f"{APPID}.lang"), 0o644))
    data_entries.append((f"{base}/{APPID}.env", read_text(tos_dir / f"{APPID}.env"), 0o644))
    data_entries.append(
        (f"{base}/images/icons/{APPID}.svg", read_text(tos_dir / "images" / "icons" / f"{APPID}.svg"), 0o644)
    )
    data_entries.append((f"{base}/bin/{APPID}", go_bin.read_bytes(), 0o755))
    data_entries.append(
        (f"{base}/init.d/{APPID}.service", read_text(tos_dir / "init.d" / f"{APPID}.service"), 0o644)
    )
    data_entries.append((f"{base}/webui.bz2", build_webui_bz2(tos_dir / "webui", mtime), 0o644))

    # Prebuilt Vite front-end: this is the real Mopai UI served by the Go binary.
    data_entries.append((f"{base}/site", None, 0o755))
    for p in sorted(site_dir.rglob("*")):
        rel = p.relative_to(site_dir).as_posix()
        arc = f"{base}/site/{rel}"
        if p.is_dir():
            data_entries.append((arc, None, 0o755))
        elif p.is_file():
            raw = normalize_lf_no_bom(p.read_bytes()) if p.suffix.lower() in TEXT_EXTENSIONS else p.read_bytes()
            data_entries.append((arc, raw, 0o644))

    # Compliance & license notices
    for src, dst in (
        (repo_root / "LICENSE", "LICENSE"),
        (tos_dir / "README.md", "README.md"),
    ):
        if src.is_file():
            data_entries.append((f"{base}/{dst}", read_text(src), 0o644))

    installed_kb = max(1, sum(len(x[1]) for x in data_entries if isinstance(x[1], bytes)) // 1024)
    data_tar_gz = build_tar_gz(data_entries, mtime, compresslevel=6)

    # 3. Assemble control.tar.gz
    ctrl_text = read_text(tos_dir / "DEBIAN" / "control").decode("utf-8")
    ctrl_lines = []
    inserted_size = False
    for line in ctrl_text.splitlines():
        if line.startswith("Architecture:"):
            ctrl_lines.append(f"Architecture: {dpkg_arch}")
        elif line.startswith("Version:"):
            ctrl_lines.append(f"Version: {version}")
            ctrl_lines.append(f"Installed-Size: {installed_kb}")
            inserted_size = True
        else:
            ctrl_lines.append(line)
    if not inserted_size:
        ctrl_lines.insert(2, f"Installed-Size: {installed_kb}")
    ctrl_bytes = ("\n".join(ctrl_lines).rstrip("\n") + "\n").encode("utf-8")

    md5_lines = []
    for arcname, payload, _mode in data_entries:
        if isinstance(payload, bytes):
            digest = hashlib.md5(payload).hexdigest()
            rel = arcname.removeprefix("./")
            md5_lines.append(f"{digest}  {rel}")
    md5_bytes = ("\n".join(md5_lines) + "\n").encode("utf-8")

    ctrl_entries = [
        (".", None, 0o755),
        ("./control", ctrl_bytes, 0o644),
        ("./md5sums", md5_bytes, 0o644),
    ]
    for sname in ("preinst", "postinst", "prerm", "postrm"):
        sp = tos_dir / "DEBIAN" / sname
        if sp.is_file():
            ctrl_entries.append((f"./{sname}", read_text(sp), 0o755))

    control_tar_gz = build_tar_gz(ctrl_entries, mtime, compresslevel=9)

    # 4. Pack final Debian AR archive
    out_dir.mkdir(parents=True, exist_ok=True)
    deb_path = out_dir / f"{APPID}_{platform_name}.deb"
    ar_bytes = pack_ar_archive(
        [
            ("debian-binary", b"2.0\n", 0o100644),
            ("control.tar.gz", control_tar_gz, 0o100644),
            ("data.tar.gz", data_tar_gz, 0o100644),
        ],
        mtime,
    )
    deb_path.write_bytes(ar_bytes)
    return deb_path


def validate_tos_deb(deb_path: pathlib.Path, expected_platform: str) -> list:
    errors: list = []
    ar = parse_ar(deb_path.read_bytes())
    if ar.get("debian-binary") != b"2.0\n":
        errors.append("[debian-binary] Must be '2.0\\n'")
    if "control.tar.gz" not in ar or "data.tar.gz" not in ar:
        return errors + ["[package_unzip_failed] Missing control.tar.gz or data.tar.gz"]

    ctrl_files: dict = {}
    with tarfile.open(fileobj=io.BytesIO(ar["control.tar.gz"]), mode="r:gz") as tf:
        for m in tf.getmembers():
            key = m.name.lstrip("./")
            payload = tf.extractfile(m).read() if m.isfile() else b""
            ctrl_files[key] = (m, payload)

    if "control" not in ctrl_files:
        errors.append("[DEBIAN/control] Missing control file")
    else:
        ctrl_txt = ctrl_files["control"][1].decode("utf-8")
        if "\r" in ctrl_txt:
            errors.append("[DEBIAN/control] Contains CR/CRLF")
        expected_arch = DPKG_ARCH[expected_platform]
        if f"Architecture: {expected_arch}" not in ctrl_txt:
            errors.append(f"[DEBIAN/control] Architecture mismatch (expected {expected_arch})")

    for sname in ("preinst", "postinst", "prerm", "postrm"):
        if sname in ctrl_files:
            ti, sdata = ctrl_files[sname]
            if (ti.mode & 0o777) != 0o755:
                errors.append(f"[DEBIAN/{sname}] Mode must be 0755, got {oct(ti.mode)}")
            if b"\r" in sdata:
                errors.append(f"[DEBIAN/{sname}] Contains CRLF")
            if not sdata.startswith(b"#!/bin/bash\n"):
                errors.append(f"[DEBIAN/{sname}] Must start with #!/bin/bash")
            stxt = sdata.decode("utf-8")
            for forbidden in ("useradd", "adduser", "userdel", "apt install", "apt-get install"):
                for line in stxt.splitlines():
                    stripped = line.strip()
                    if not stripped.startswith("#") and re.search(rf"\b{re.escape(forbidden)}\b", stripped):
                        errors.append(f"[DEBIAN/{sname}] Contains prohibited command '{forbidden}'")

    data_files: dict = {}
    with tarfile.open(fileobj=io.BytesIO(ar["data.tar.gz"]), mode="r:gz") as tf:
        for m in tf.getmembers():
            key = m.name.lstrip("./")
            payload = tf.extractfile(m).read() if m.isfile() else b""
            data_files[key] = (m, payload)
            if m.uid != 0 or m.gid != 0:
                errors.append(f"[data.tar.gz] Non-root owner {m.uid}:{m.gid} on {key}")

    required = (
        f"usr/local/{APPID}/config.ini",
        f"usr/local/{APPID}/{APPID}.lang",
        f"usr/local/{APPID}/{APPID}.env",
        f"usr/local/{APPID}/images/icons/{APPID}.svg",
        f"usr/local/{APPID}/init.d/{APPID}.service",
        f"usr/local/{APPID}/bin/{APPID}",
        f"usr/local/{APPID}/webui.bz2",
        f"usr/local/{APPID}/site/index.html",
        f"usr/local/{APPID}/site/mopai-collector.zip",
    )
    for rpath in required:
        if rpath not in data_files:
            errors.append(f"[missing_required_files] Missing required entry: {rpath}")

    if errors:
        return errors

    # config.ini checks
    cfg_bytes = data_files[f"usr/local/{APPID}/config.ini"][1]
    if cfg_bytes.startswith(b"\xef\xbb\xbf") or b"\r" in cfg_bytes:
        errors.append("[invalid_config_ini] BOM or CRLF detected")
    cfg = json.loads(cfg_bytes.decode("utf-8"))
    for k in (
        "id", "icon", "publisher", "exec", "version", "low_version", "help",
        "category", "platform", "application_type", "user", "system_id", "package",
    ):
        if k not in cfg or cfg[k] in (None, ""):
            errors.append(f"[invalid_config_ini] Missing '{k}'")
    if cfg.get("id") != APPID:
        errors.append(f"[app_id_mismatch] id={cfg.get('id')} != {APPID}")
    if cfg.get("platform") != expected_platform:
        errors.append(f"[platform_mismatch] platform={cfg.get('platform')} != {expected_platform}")
    if "type" in cfg:
        errors.append("[config.ini] 'type' field is forbidden for open_path apps")
    if cfg.get("open_path") is not True or "${ip}" not in str(cfg.get("path", "")):
        errors.append("[config.ini] External open app must set open_path=true and use ${ip}")
    if cfg.get("user") == "root":
        errors.append("[One-Vote-Veto] user must not be root")

    # Language file checks
    lang_bytes = data_files[f"usr/local/{APPID}/{APPID}.lang"][1]
    if lang_bytes.startswith(b"\xef\xbb\xbf") or b"\r" in lang_bytes:
        errors.append("[invalid_language_files] BOM or CRLF detected")
    cp = configparser.ConfigParser(interpolation=None)
    cp.read_string(lang_bytes.decode("utf-8"))
    for tag in FULL_26_LANGS:
        if tag not in cp:
            errors.append(f"[app.lang] Missing [{tag}]")
        else:
            for field in ("name", "auth", "descript"):
                if not cp[tag].get(field, "").strip().strip('"').strip():
                    errors.append(f"[app.lang] Empty '{field}' in [{tag}]")

    # SVG checks
    svg_bytes = data_files[f"usr/local/{APPID}/images/icons/{APPID}.svg"][1]
    if len(svg_bytes) > 50 * 1024:
        errors.append("[icon_validation_failed] SVG > 50 KB")
    svg_text = svg_bytes.decode("utf-8")
    if "<!DOCTYPE" in svg_text.upper() or "<!ENTITY" in svg_text.upper():
        errors.append("[icon_validation_failed] Forbidden DOCTYPE/ENTITY")
    root = ET.fromstring(svg_text)
    tag_count = 0
    for elem in root.iter():
        tag_count += 1
        local_name = elem.tag.split("}")[-1].lower()
        if local_name in {"script", "foreignobject", "iframe", "object", "embed", "image", "text"}:
            errors.append(f"[icon_validation_failed] Forbidden tag <{local_name}>")
    if tag_count > 50:
        errors.append(f"[icon_validation_failed] SVG has {tag_count} tags (>50)")

    # systemd unit checks
    svc_text = data_files[f"usr/local/{APPID}/init.d/{APPID}.service"][1].decode("utf-8")
    if "\r" in svc_text:
        errors.append("[systemd] Contains CRLF")
    for req_directive in (
        f"User={APPID}",
        f"Group={APPID}",
        "NoNewPrivileges=true",
        "ProtectSystem=strict",
        "ProtectHome=true",
        "ReadWritePaths=",
        "WantedBy=multi-user.target",
    ):
        if req_directive not in svc_text:
            errors.append(f"[systemd] Missing {req_directive}")
    active_lines = [l.strip() for l in svc_text.splitlines() if l.strip() and not l.strip().startswith("#")]
    if any(l.startswith("PrivateTmp=") and l.split("=", 1)[1].strip().lower() in ("true", "yes", "1") for l in active_lines):
        errors.append("[systemd] PrivateTmp=true is forbidden")
    if any(l.startswith(("Restart=", "RestartSec=")) for l in active_lines):
        errors.append("[systemd] Restart=/RestartSec= must not be set")

    # Executable permissions & ELF target architecture checks
    exec_path = f"usr/local/{APPID}/bin/{APPID}"
    if (data_files[exec_path][0].mode & 0o777) != 0o755:
        errors.append(f"[mode] {exec_path} must be 0755")

    expected_elf_machine = ELF_MACHINE[expected_platform]
    for fpath, (_ti, fbytes) in data_files.items():
        if len(fbytes) >= 20 and fbytes[:4] == b"\x7fELF":
            e_machine = int.from_bytes(fbytes[18:20], byteorder="little")
            if e_machine != expected_elf_machine:
                errors.append(
                    f"[platform_mismatch] ELF {fpath} has e_machine={e_machine}, expected {expected_elf_machine}"
                )

    return errors


def main() -> int:
    parser = argparse.ArgumentParser(description="Build & validate TerraMaster TOS 7 .deb packages for mopai")
    parser.add_argument("--platforms", nargs="+", default=["x86_64", "aarch64"], choices=["x86_64", "aarch64"])
    parser.add_argument("--go-bin-dir", required=True, help="Dir containing mopai-x86_64 and mopai-aarch64")
    parser.add_argument("--site-dir", required=True, help="Vite dist/ directory of the Mopai front-end")
    parser.add_argument("--out-dir", default="dist/tos", help="Output dir for .deb packages")
    args = parser.parse_args()

    tos_dir = pathlib.Path(__file__).resolve().parent
    repo_root = tos_dir.parent.parent
    out_dir = pathlib.Path(args.out_dir).resolve()
    go_bin_dir = pathlib.Path(args.go_bin_dir).resolve()
    site_dir = pathlib.Path(args.site_dir).resolve()

    if not (site_dir / "index.html").is_file():
        print(f"[FATAL] site dir missing index.html: {site_dir}")
        return 2
    if not (site_dir / "mopai-collector.zip").is_file():
        print(f"[FATAL] site dir missing mopai-collector.zip: {site_dir}")
        return 2

    built = []
    print("=== [1/2] Building TerraMaster TOS 7 single-package .deb archives ===")
    for plat in args.platforms:
        go_bin = go_bin_dir / f"{APPID}-{plat}"
        if not go_bin.is_file():
            print(f"[FATAL] missing Go binary: {go_bin}")
            return 2
        deb_file = build_platform_deb(repo_root, tos_dir, go_bin, site_dir, out_dir, plat)
        size_mb = deb_file.stat().st_size / (1024 * 1024)
        print(f"  Built: {deb_file.name} ({size_mb:.2f} MiB)")
        built.append((plat, deb_file))

    print("=== [2/2] Validating packages against TOS 7 Chapter 16 standards ===")
    sha_lines = []
    ok = True
    for plat, deb_file in built:
        errs = validate_tos_deb(deb_file, plat)
        digest = hashlib.sha256(deb_file.read_bytes()).hexdigest()
        sha_lines.append(f"{digest}  {deb_file.name}")
        if errs:
            ok = False
            print(f"  [FAIL] {deb_file.name}:")
            for e in errs:
                print(f"    - {e}")
        else:
            print(f"  [PASS] {deb_file.name} | SHA-256: {digest}")

    sha_file = out_dir / "SHA256SUMS"
    sha_file.write_bytes(("\n".join(sha_lines) + "\n").encode("utf-8"))
    print(f"\nChecksums written to: {sha_file}")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
