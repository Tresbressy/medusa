"""Check every packaged 64-bit ELF LOAD segment in a Medusa APK or AAB."""

import struct
import sys
from zipfile import ZipFile


PAGE_SIZE = 16 * 1024
ELF64_PROGRAM_HEADER = struct.Struct("<IIQQQQQQ")


def check_library(name, data):
    if data[:6] != b"\x7fELF\x02\x01":
        raise ValueError(f"{name}: expected a little-endian 64-bit ELF library")

    table_offset, = struct.unpack_from("<Q", data, 32)
    entry_size, entry_count = struct.unpack_from("<HH", data, 54)
    if entry_size != ELF64_PROGRAM_HEADER.size or table_offset + entry_size * entry_count > len(data):
        raise ValueError(f"{name}: invalid ELF program header table")

    load_count = 0
    for index in range(entry_count):
        kind, _, offset, address, _, _, _, alignment = ELF64_PROGRAM_HEADER.unpack_from(
            data, table_offset + index * entry_size
        )
        if kind != 1:  # PT_LOAD
            continue
        load_count += 1
        if alignment < PAGE_SIZE or (address - offset) % PAGE_SIZE:
            raise ValueError(f"{name}: LOAD segment {index} is not 16 KB aligned (p_align={alignment:#x})")

    if load_count == 0:
        raise ValueError(f"{name}: no LOAD segments")


def main(path):
    prefix = "base/lib/" if path.lower().endswith(".aab") else "lib/"
    with ZipFile(path) as archive:
        libraries = [name for name in archive.namelist() if name.startswith(prefix) and name.endswith(".so")]
        if not any(name.endswith("/libmedusa_remote.so") for name in libraries):
            raise ValueError("libmedusa_remote.so is missing from the package")
        for name in libraries:
            check_library(name, archive.read(name))
            print(f"{name}: 16 KB ELF alignment verified")


if __name__ == "__main__":
    try:
        main(sys.argv[1])
    except (ValueError, struct.error) as error:
        sys.exit(str(error))
