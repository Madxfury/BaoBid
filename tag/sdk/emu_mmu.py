"""Run a BaoBid BAO_MMU build under the Dabao SDK's emulator rig (tools/emu),
delivering ecalls and faults to the firmware's own trap handler (the stock
rig stops on them). See README.md.

  RRAM_BIN=rram.bin python3 emu_mmu.py <sdk>/tools/emu <elf> [instructions]

RRAM_BIN, if set, is written at 0x60160000 first (a test key record: never
a real one). Unicorn notes: an S-mode ecall arrives as cause 8, and machine
CSRs only take writes once the hart is back in machine mode."""
import sys, struct
sys.path.insert(0, sys.argv[1])
import baochip_emu as be
from baochip_emu import BaochipRig
import unicorn.riscv_const as rc

class MmuRig(BaochipRig):
    def __init__(self):
        super().__init__()
        self.csr.update({0x9C0: 0, 0xDC0: 0})
        self.traps = []
    def _hook_intr(self, uc, intno, user):
        pc = uc.reg_read(rc.UC_RISCV_REG_PC)
        if intno == 2:
            insn = struct.unpack('<I', uc.mem_read(pc - 4, 4))[0]
            if insn == 0x0000500F:
                return
            if (insn & 0x7F) == 0x73 and ((insn >> 12) & 7) != 0 and (insn >> 20) in self.csr:
                return super()._hook_intr(uc, intno, user)
        if intno in (1, 2, 5, 7, 8, 9, 12, 13, 15):
            priv = uc.reg_read(rc.UC_RISCV_REG_PRIV)
            epc = pc - 4 if intno in (8, 9, 2) else pc
            try: tval = uc.reg_read(rc.UC_RISCV_REG_MTVAL)
            except Exception: tval = 0
            self.traps.append((intno, hex(epc), priv, hex(tval)))
            if intno not in (8, 9) and len([t for t in self.traps if t[0] not in (8,9)]) > 3:
                raise be.RigFatal()
            uc.reg_write(rc.UC_RISCV_REG_PRIV, 3)
            ms = uc.reg_read(rc.UC_RISCV_REG_MSTATUS)
            new = ms & ~((1 << 3) | (1 << 7) | (3 << 11))
            if ms & (1 << 3): new |= (1 << 7)
            new |= (priv & 3) << 11
            uc.reg_write(rc.UC_RISCV_REG_MSTATUS, new)
            uc.reg_write(rc.UC_RISCV_REG_MEPC, epc)
            uc.reg_write(rc.UC_RISCV_REG_MCAUSE, 8 + priv if intno == 8 else intno)
            uc.reg_write(rc.UC_RISCV_REG_PRIV, 3)
            uc.reg_write(rc.UC_RISCV_REG_PC, uc.reg_read(rc.UC_RISCV_REG_MTVEC) & ~3)
            return
        return super()._hook_intr(uc, intno, user)

rig = MmuRig()
rig.insns_per_ms = 200
rig.max_insns = int(sys.argv[3]) if len(sys.argv) > 3 else 5000000
rig.load_elf(sys.argv[2])
import os
if os.environ.get('RRAM_BIN'):
    rig.mu.mem_write(0x60160000, open(os.environ['RRAM_BIN'],'rb').read())
rig.run_until(None)
print("instructions:", rig.insns)
print("pc:", hex(rig.mu.reg_read(rc.UC_RISCV_REG_PC)), "priv:", rig.mu.reg_read(rc.UC_RISCV_REG_PRIV))
nt=[t for t in rig.traps if t[0] not in (8,9)]
print("traps:", len(rig.traps), rig.traps[:6])
print("uart:", bytes(rig.uart_out)[:2500].decode(errors='replace'))
for v in rig.violations[:5]: print("VIOLATION:", v)
for w in rig.warnings[:10]: print("warn:", w)
