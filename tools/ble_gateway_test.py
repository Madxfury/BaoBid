#!/usr/bin/env python3
"""Check a TAG's Bluetooth link from the Mac, acting as the gateway.

Needs bleak, and Bluetooth permission for the app it runs in (Terminal,
VS Code, ...): macOS asks the first time.

  python3 ble_gateway_test.py            # first TAG found
  python3 ble_gateway_test.py "TAG 1"    # a specific one

It connects over the Nordic UART Service, sends WHO and waits for "HELLO <name> <mac>",
then checks PING/PONG, a LOT and the Dabao's heartbeat, and ends with
PASS or FAIL. No button presses needed.
"""

import asyncio
import re
import sys

from bleak import BleakClient, BleakScanner

NUS_SERVICE = "6e400001-b5a3-f393-e0a9-e50e24dcca9e"
NUS_RX = "6e400002-b5a3-f393-e0a9-e50e24dcca9e"   # we write here
NUS_TX = "6e400003-b5a3-f393-e0a9-e50e24dcca9e"   # TAG notifies here


async def main(want):
    print("Scanning for BaoBid TAGs ...")
    found = await BleakScanner.discover(timeout=6.0, return_adv=True)
    tags = [(d, a) for d, a in found.values()
            if NUS_SERVICE in [u.lower() for u in a.service_uuids]
            or (a.local_name or d.name or "").startswith("BaoBid")]
    for d, a in tags:
        print(f"  found {a.local_name or d.name}  rssi {a.rssi}")
    if want:
        tags = [(d, a) for d, a in tags if want in (a.local_name or d.name or "")]
    if not tags:
        print("FAIL  no TAG found")
        return 1
    dev = tags[0][0]

    lines = asyncio.Queue()
    buf = bytearray()

    def on_notify(_, data):
        buf.extend(data)
        while b"\n" in buf:
            i = buf.index(b"\n")
            text = buf[:i].decode(errors="replace").strip()
            del buf[:i + 1]
            if text:
                lines.put_nowait(text)

    async def expect(pattern, timeout=5.0):
        rx = re.compile(pattern)
        end = asyncio.get_event_loop().time() + timeout
        while True:
            left = end - asyncio.get_event_loop().time()
            if left <= 0:
                return None
            try:
                text = await asyncio.wait_for(lines.get(), left)
            except asyncio.TimeoutError:
                return None
            print(f"  TAG -> gateway   {text}")
            m = rx.search(text)
            if m:
                return m

    results = []

    def check(name, ok):
        results.append(ok)
        print(f"{'PASS' if ok else 'FAIL'}  {name}")

    async with BleakClient(dev) as client:
        check("connected", client.is_connected)
        await client.start_notify(NUS_TX, on_notify)

        async def send(line):
            print(f"  gateway -> TAG   {line}")
            await client.write_gatt_char(NUS_RX, (line + "\n").encode(), response=True)

        await send("WHO")
        check("WHO -> HELLO with the TAG's name", await expect(r"^HELLO TAG \S+ [0-9A-F:]{17}$") is not None)
        await send("PING")
        check("PING -> PONG", await expect(r"^PONG$") is not None)
        await send("LOT 42 500 50 Bluetooth test lot with a long title")
        check("LOT reaches the Dabao", await expect(r"^HB .*st=open lot=42 price=500", 6) is not None)
        await send("lockdown")
        await send("PING")
        check("refused word not forwarded, link still fine", await expect(r"^PONG$") is not None)
        await send("IDLE")
        check("IDLE reaches the Dabao", await expect(r"^HB .*st=idle", 6) is not None)

    ok = all(results)
    print("\nBLE TEST " + ("PASS" if ok else "FAIL"))
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(asyncio.run(main(sys.argv[1] if len(sys.argv) > 1 else "")))
