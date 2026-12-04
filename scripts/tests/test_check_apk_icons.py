import importlib.util
import struct
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from zipfile import ZipFile

SCRIPT = Path(__file__).resolve().parents[1] / 'check-apk-icons.py'
SPEC = importlib.util.spec_from_file_location('check_apk_icons', SCRIPT)
CHECK = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(CHECK)

SCHEMA = 'http://schemas.android.com/apk/res/android:'
PNG_HEADER = b'\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR'
LAUNCHERS = {'ic_launcher': '0x7f020000', 'ic_launcher_round': '0x7f020002'}
FG = '0x7f020001'
BG = '0x7f010000'


def attribute(name, ref):
    return f'    A: {SCHEMA}{name}(0x01010199)=@{ref}\n'


class CheckApkIconsTest(unittest.TestCase):
    def check_fixture(self, *, root='adaptive-icon', background=BG, anydpi=True, wrong_size=False):
        with tempfile.TemporaryDirectory() as tmp:
            apk = Path(tmp) / 'sloy.apk'
            resources = [f'    resource {BG} color/ic_launcher_background\n']
            xml = {'AndroidManifest.xml': ('  E: application (line=1)\n' +
                                          attribute('icon', LAUNCHERS['ic_launcher']) +
                                          attribute('roundIcon', LAUNCHERS['ic_launcher_round']))}
            with ZipFile(apk, 'w') as archive:
                for icon_index, (name, resource_id) in enumerate(
                    [*LAUNCHERS.items(), ('ic_launcher_foreground', FG)]
                ):
                    resources.append(f'    resource {resource_id} mipmap/{name}\n')
                    if name in LAUNCHERS and anydpi:
                        path = f'res/{icon_index}X.xml'
                        resources.append(f'      (anydpi) (file) {path} type=XML\n')
                        xml[path] = (f'  E: {root if icon_index == 1 else "adaptive-icon"} (line=2)\n'
                                     '      E: foreground (line=3)\n' + attribute('drawable', FG) +
                                     '      E: background (line=4)\n' +
                                     attribute('drawable', background if icon_index == 1 else BG))
                    for density, scale in (('mdpi', 1), ('hdpi', 1.5), ('xhdpi', 2),
                                           ('xxhdpi', 3), ('xxxhdpi', 4)):
                        path = f'res/{icon_index}{density[0:3]}{scale}.png'
                        resources.append(f'      ({density}) (file) {path} type=PNG\n')
                        size = int(scale * (108 if resource_id == FG else 48))
                        width = size - int(wrong_size and name == 'ic_launcher_round' and density == 'mdpi')
                        archive.writestr(path, PNG_HEADER + struct.pack('>II', width, size))

            def dump(command, *, text):
                if command[2] == 'resources':
                    return ''.join(resources)
                return xml[command[4]]

            with patch.object(CHECK.subprocess, 'check_output', side_effect=dump):
                CHECK.check_icons('aapt2', apk)

    def test_accepts_shortened_paths(self):
        self.check_fixture()

    def test_rejects_missing_adaptive_variant(self):
        with self.assertRaisesRegex(ValueError, 'has no XML for anydpi'):
            self.check_fixture(anydpi=False)

    def test_rejects_wrong_round_icon_root(self):
        with self.assertRaisesRegex(ValueError, 'res/1X.xml must contain an adaptive icon'):
            self.check_fixture(root='layer-list')

    def test_rejects_wrong_round_icon_background_reference(self):
        with self.assertRaisesRegex(ValueError, '<background> android:drawable'):
            self.check_fixture(background=FG)

    def test_rejects_wrong_png_dimensions(self):
        with self.assertRaisesRegex(ValueError, '48x48 PNG'):
            self.check_fixture(wrong_size=True)
