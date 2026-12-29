// Original test signals. The ROM programs configure hardware oscillators directly.
export function pulseNsf() {
    const bytes = new Uint8Array(0x80 + 0x4011);
    const view = new DataView(bytes.buffer);
    bytes.set([0x4e, 0x45, 0x53, 0x4d, 0x1a, 1, 1, 1]);
    view.setUint16(8, 0x8000, true);
    view.setUint16(10, 0x8000, true);
    const stores = [
        [0x4015, 0x01], // Enable square 1 while setting its period.
        [0x4000, 0xbf], [0x4001, 0x00], [0x4002, 253], [0x4003, 0x00],
        [0x4010, 0x4f], [0x4011, 64], [0x4012, 0], [0x4013, 1],
        [0x4015, 0x11], // Loop the synthetic DMC signal alongside the square.
    ];
    const code = stores.flatMap(([register, value]) => [0xa9, value, 0x8d, register & 0xff, register >> 8]);
    code.push(0x60); // RTS from init.
    view.setUint16(12, 0x8000 + code.length, true);
    view.setUint16(0x6e, 16639, true);
    bytes.set([...code, 0x60], 0x80); // Play callback has no work for sustained tones.
    bytes.fill(0xf0, 0x4080, 0x4091);
    return bytes;
}

export function loopSpc() {
    const bytes = new Uint8Array(0x10200);
    const view = new DataView(bytes.buffer);
    bytes.set(new TextEncoder().encode('SNES-SPC700 Sound File Data v0.30'));
    bytes.set([0x1a, 0x1a, 0x1b, 30], 33);
    view.setUint16(0x25, 0x0200, true);
    // Key on voice 1 through the DSP port and then keep the CPU in place.
    bytes.set([0x8f, 0x4c, 0xf2, 0x8f, 0x01, 0xf3, 0x2f, 0xfe], 0x300);
    const dsp = bytes.subarray(0x10100);
    dsp.set([0x60, 0x48, 0, 0x10, 0, 0, 0, 0x7f]);
    dsp[0x0c] = dsp[0x1c] = 0x7f;
    dsp[0x5d] = 0x10;
    dsp[0x6c] = 0x20;
    view.setUint16(0x1100, 0x2000, true);
    view.setUint16(0x1102, 0x2000, true);
    // 64 BRR samples per cycle at 32 kHz gives a 500 Hz tone. Repeat twice in RAM.
    const step = i => Math.round(6 * Math.sin(2 * Math.PI * i / 64)) & 15;
    for (let block = 0; block < 8; block++) {
        const offset = 0x2100 + block * 9;
        bytes[offset] = 0xb0 | (block === 7 ? 3 : 0);
        for (let pair = 0; pair < 8; pair++) {
            const i = block * 16 + pair * 2;
            bytes[offset + pair + 1] = step(i) << 4 | step(i + 1);
        }
    }
    return bytes;
}
