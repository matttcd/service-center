import importlib.util
import sys
import unittest
from pathlib import Path
from unittest.mock import patch, MagicMock

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'server/printer'))
from zpl_printer import generate_zpl

spec = importlib.util.spec_from_file_location('windows_print', Path(__file__).resolve().parents[2] / 'server/printer/windows_print.py')
printer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(printer)
bridge_spec = importlib.util.spec_from_file_location('print_bridge', Path(__file__).resolve().parents[2] / 'server/printer/print_bridge.py')
bridge = importlib.util.module_from_spec(bridge_spec)
bridge_spec.loader.exec_module(bridge)


class WindowsPrintingTest(unittest.TestCase):
    def test_zpl_includes_the_actual_repair_without_command_injection(self):
        value = generate_zpl('OS0001', 'Samsung A15', 'Ana Pérez', '2026-11-19', 'Reparación: Módulo^XZ~JA')
        self.assertIn('Reparacion: ModuloXZJA', value)
        self.assertEqual(value.count('^XZ'), 1)

    def test_native_zpl_receives_the_repair(self):
        with patch.object(printer, 'require_printer', return_value='Etiquetas'), patch.object(printer, 'raw_print', return_value=12) as send:
            result = printer.execute({'action': 'zpl', 'printer': 'Etiquetas', 'label': {'orderNumber': 'OS0001', 'work': 'Reparación: Batería'}})
            self.assertEqual(result['jobId'], 12)
            self.assertIn(b'Reparacion: Bateria', send.call_args.args[1])

    def test_administrator_group_is_rejected_even_when_uac_marks_it_deny_only(self):
        security = MagicMock()
        security.TokenUser = 1
        security.TokenGroups = 2
        security.CreateWellKnownSid.return_value = 'admins'
        security.ConvertSidToStringSid.side_effect = lambda sid: sid
        security.GetTokenInformation.side_effect = lambda token, kind: ('user-sid', 0) if kind == 1 else [('admins', 0x10)]
        with patch.dict(sys.modules, {'win32security': security}):
            result = printer.execute({'action': 'validate-account', 'account': 'PC\\usuario', 'password': 'fake'})
            self.assertTrue(result['admin'])
            security.LogonUser.return_value.Close.assert_called_once()

    def test_missing_printer_never_falls_back(self):
        with patch.object(printer, 'printers', return_value=[]), patch.object(printer, 'pdf_print') as send:
            with self.assertRaises(ValueError):
                printer.execute({'action': 'pdf', 'printer': 'No existe', 'pdf': 'JVBERg=='})
            send.assert_not_called()

    def test_offline_queue_rejects_before_submission(self):
        with patch.object(printer, 'printers', return_value=[{'pPrinterName': 'Etiquetas', 'Status': 0x80}]), patch.object(printer, 'pdf_print') as send:
            with self.assertRaises(ValueError):
                printer.execute({'action': 'pdf', 'printer': 'Etiquetas', 'pdf': 'JVBERg=='})
            send.assert_not_called()

    def test_invalid_pdf_never_reaches_renderer(self):
        with patch.object(printer, 'require_printer', return_value='A4'), patch.object(printer, 'pdf_print') as send:
            with self.assertRaises(ValueError):
                printer.execute({'action': 'pdf', 'printer': 'A4', 'pdf': 'aHRtbA=='})
            send.assert_not_called()

    def test_success_reports_submission_not_physical_completion(self):
        with patch.object(printer, 'require_printer', return_value='A4'), patch.object(printer, 'pdf_print') as send:
            result = printer.execute({'action': 'pdf', 'printer': 'A4', 'pdf': 'JVBERg==', 'settings': 'noscale'})
            self.assertEqual(result, {'ok': True, 'status': 'submitted'})
            send.assert_called_once_with('A4', b'%PDF', 'noscale', 1)

    def test_pdf_temporary_file_removed_on_spooler_failure(self):
        with patch.object(printer.subprocess, 'run', return_value=MagicMock(returncode=5)) as run, patch.dict(printer.os.environ, {'SUMATRA_PDF': __file__}):
            with self.assertRaises(ValueError):
                printer.pdf_print('A4', b'%PDF', 'fit')
            filename = run.call_args.args[0][-1]
            self.assertFalse(Path(filename).exists())

    def test_labels_keep_original_orientation_and_a4_keeps_fit(self):
        for settings, expected in [('noscale', 'noscale,disable-auto-rotation'), ('fit', 'fit')]:
            with self.subTest(settings=settings):
                with patch.object(printer.subprocess, 'run', return_value=MagicMock(returncode=0)) as run, patch.dict(printer.os.environ, {'SUMATRA_PDF': __file__}):
                    printer.pdf_print('Etiquetas', b'%PDF', settings)
                    arguments = run.call_args.args[0]
                    self.assertEqual(arguments[arguments.index('-print-settings') + 1], expected)
                    self.assertFalse(Path(arguments[-1]).exists())

    def test_unknown_action_rejected(self):
        with self.assertRaises(ValueError):
            printer.execute({'action': 'shell'})

    def test_pdf_copies_are_passed_to_sumatra_in_one_job(self):
        with patch.object(printer.subprocess, 'run', return_value=MagicMock(returncode=0)) as run, patch.dict(printer.os.environ, {'SUMATRA_PDF': __file__}), patch.object(printer, 'require_printer', return_value='A4'):
            printer.execute({'action': 'pdf', 'printer': 'A4', 'pdf': 'JVBERg==', 'copies': 3})
            run.assert_called_once()
            arguments = run.call_args.args[0]
            self.assertEqual(arguments[arguments.index('-print-settings') + 1], 'fit,3x')

    def test_invalid_copies_never_reach_sumatra(self):
        for copies in [0, -1, 1.5, 100, '2', None, True]:
            with self.subTest(copies=copies), patch.object(printer, 'require_printer', return_value='A4'), patch.object(printer.subprocess, 'run') as run:
                with self.assertRaises(ValueError):
                    printer.execute({'action': 'pdf', 'printer': 'A4', 'pdf': 'JVBERg==', 'copies': copies})
                run.assert_not_called()


class BridgeCopiesTest(unittest.TestCase):
    def test_copies_are_submitted_as_one_job(self):
        with patch.object(bridge.subprocess, 'run', return_value=MagicMock(returncode=0)) as run, patch.object(bridge, 'SUMATRA_PDF', __file__):
            self.assertEqual(bridge.print_pdf(b'%PDF', 'A4', 2), (True, None))
            run.assert_called_once()
            arguments = run.call_args.args[0]
            self.assertEqual(arguments[arguments.index('-print-settings') + 1], '2x')

    def test_invalid_copies_are_rejected(self):
        for copies in [0, -1, 1.5, 100, '2', None, True]:
            with self.subTest(copies=copies), patch.object(bridge.subprocess, 'run') as run:
                ok, error = bridge.print_pdf(b'%PDF', 'A4', copies)
                self.assertFalse(ok)
                self.assertIn('copias', error)
                run.assert_not_called()


if __name__ == '__main__':
    unittest.main()
