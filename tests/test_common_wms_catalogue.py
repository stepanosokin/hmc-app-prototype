"""Full catalogue behaviour through the GIS gateway; tiny GRIBs are fixtures."""
import io
import hashlib
import json
import os
import uuid
import re
import subprocess
import sys
import unittest
from pathlib import Path
import xml.etree.ElementTree as ET
from contextlib import contextmanager
from unittest.mock import patch

import requests
from PIL import Image


@contextmanager
def catalogue_phase(description):
    try:
        yield
    except Exception as error:
        error.add_note(description)
        raise


class CatalogueFixture(unittest.TestCase):
    base = 'http://gateway:8000'

    def get(self, params=None, expected=200):
        response = requests.get(self.base + '/gis/v1/wms', params=params, timeout=90)
        self.assertEqual(response.status_code, expected, response.text[:300] if expected != 200 else response.content[:80])
        return response

    def publish(self, model, specs, rename=None, legacy_intervals=()):
        from test_field_nodata import temperature_frame
        from publication import revisions, worker, wind_speed
        from publication.domain import ROOT, database
        from decoder.sampling import file_hash
        from decoder.sampling import canonical
        current_metadata = revisions.field_metadata
        def historical_metadata(*args, **kwargs):
            metadata = current_metadata(*args, **kwargs)
            if metadata.get('interval'):
                for key in ('time_increment_type', 'time_increment_unit', 'time_increment'):
                    metadata['field_identity'].pop(key)
                metadata['field'] = 'GRIB2:' + hashlib.sha256(canonical(metadata['field_identity'])).hexdigest()
            return metadata
        frames = []
        for value, keys in specs:
            # ecCodes must know the reference date before constructing the
            # interval's absolute end date from startStep/endStep.
            ordered = {key: keys[key] for key in ('dataDate', 'dataTime') if key in keys}
            ordered.update(keys)
            frames.append(temperature_frame([value] * 12, **ordered))
        source = Path('/evidence') / ('catalogue-' + uuid.uuid4().hex + '.grib2')
        source.write_bytes(b''.join(frames))
        self.delivery = source
        identifier = worker.submit('2026-10-21T12:00:00Z',
                                   {'source_profile': 'grib2-fields', 'fixture': 'actual', 'model': model})
        with database() as cursor:
            cursor.execute('UPDATE app.jobs SET source_name=%s WHERE id=%s', (source.name, identifier))
            cursor.execute('SELECT * FROM app.jobs WHERE id=%s', (identifier,))
            job = cursor.fetchone()
            job['request']['source_directory'] = '/evidence'
            cursor.execute('UPDATE app.jobs SET request=%s WHERE id=%s', (json.dumps(job['request']), identifier))
        directory = ROOT / identifier / uuid.uuid4().hex
        directory.mkdir(parents=True)
        entries = {}
        for index, frame in enumerate(frames):
            target = directory / str(index)
            target.mkdir()
            # Build a genuine old-schema fixture, keeping actual GRIB decoding,
            # arrays, GIS publication and all consumer requests unchanged.
            with patch.object(revisions, 'field_metadata', historical_metadata if index in legacy_intervals else current_metadata):
                numerical = revisions.normalize(source, target / 'numerical', index+1, frame, 'actual', job=job)
            if rename:
                numerical.manifest['source']['field_descriptor']['label'] = rename
            batch, relative, checksum = worker.publish_batch(job, target, numerical, commit=False)
            key = revisions.batch_key(batch['identity'])
            entries[key] = {'key': key, 'field': batch['identity']['field'], 'valid_time': batch['identity']['valid_time'],
                            'manifest_path': relative, 'manifest_sha256': checksum}
        entries = wind_speed.add(job, entries, directory)
        revision = revisions.commit_revision(job, directory, batch['identity']['run'], None, entries, key, 1, source, file_hash(source))
        worker.transition(identifier, 'published')
        return revision

    def refresh_delivery(self, model, count, success=True):
        """Queue an actual worker refresh of the fixture's managed GRIB bytes."""
        import shutil
        from publication import worker
        from publication.domain import ROOT, database
        from decoder.sampling import file_hash
        request = {'source_profile': 'grib2-fields', 'fixture': 'actual', 'model': model,
                   'hours': list(range(1, count+1)), 'recoverable': True, 'rebuild': True}
        identifier = worker.submit('2026-10-22T12:00:00Z', request)
        managed = ROOT / identifier / 'source.grib2'
        managed.parent.mkdir()
        shutil.copyfile(self.delivery, managed)
        with database() as cursor:
            cursor.execute("UPDATE app.jobs SET request=jsonb_set(request,'{source_directory}',%s::jsonb) WHERE id=%s",
                           (json.dumps('/evidence'), identifier))
            cursor.execute('UPDATE app.jobs SET managed_source=%s, checksum=%s, source_name=%s WHERE id=%s',
                           (managed.relative_to(ROOT).as_posix(), file_hash(managed), self.delivery.name, identifier))
        result = subprocess.run([sys.executable, '-m', 'publication.worker', 'once', '--job', identifier],
                                capture_output=True, text=True)
        log = Path('/evidence', 'catalogue-refresh-' + identifier + '.log')
        log.write_text(result.stdout + result.stderr)
        self.assertEqual(result.returncode, 0 if success else 1, f'Код завершения worker, журнал {log.name}\n{result.stderr[-500:]}')
        if not success:
            events = [json.loads(line) for line in result.stdout.splitlines() if line.startswith('{')]
            self.assertTrue(any(event.get('event') == 'command_failed' and event.get('error_type') == 'ValueError'
                                for event in events), f'Ожидается command_failed с ValueError, журнал {log.name}')

    def catalogue(self):
        root = ET.fromstring(self.get().content)
        resource = root.find('.//{*}GetCapabilities//{*}OnlineResource')
        assert resource is not None
        href = resource.get('{http://www.w3.org/1999/xlink}href')
        assert href is not None
        from urllib.parse import parse_qs, urlsplit
        frozen = {key: values[0] for key, values in parse_qs(urlsplit(href).query).items()}
        folder = root.find('.//{*}Capability/{*}Layer')
        assert folder is not None
        self.assertEqual(folder.findtext('{*}Title'), 'Гидрометцентр')
        self.assertIsNone(folder.find('{*}Name'))
        return {model.findtext('{*}Title'): model.findall('{*}Layer') for model in folder.findall('{*}Layer')}, frozen

@unittest.skipUnless(os.environ.get('T107_HTTP') == '1', 'requires isolated catalogue stand')
class CommonCatalogue(CatalogueFixture):
    def test_capabilities_uses_catalogue_metadata_without_numeric_chunks(self):
        from publication import revisions
        from publication.domain import ROOT, resolve_revision

        revision = resolve_revision(self.publish('WMS112-Metadata', [(280, {})]))
        entry, = revision['batches']
        batch = revisions.selected(revision, entry, numerical_only=True)
        chunk = next(ROOT / path for path in batch['assets']
                     if '.zarr/' in path and Path(path).name[0].isdigit())
        with self.temporarily_missing(chunk):
            models, frozen = self.catalogue()
            layer, = models['WMS112-Metadata']
            pinned = ET.fromstring(self.get(frozen).content)
            self.assertIsNotNone(pinned.find(f".//{{*}}Layer[{{*}}Name='{layer.findtext('{*}Name')}']"))

    def check_catalogue_leaf(self, model, leaf, frozen):
        name, title = leaf.findtext('{*}Name'), leaf.findtext('{*}Title')
        layer = f'модель {model}, слой {name!r} ({title!r})'
        with catalogue_phase(f'Оформление слоя — {layer}'):
            assert name is not None and title is not None, 'Отсутствует Name или Title'
            self.assertEqual(leaf.findtext('{*}Style/{*}Title'), title, 'Заголовок стиля отличается от заголовка слоя')
            self.assertNotIn('Поле GRIB', title, 'Видно техническое имя поля')
            self.assertNotIn(', K', title, 'В заголовке осталась исходная единица температуры')
            self.assertIn('единицы:', leaf.findtext('{*}Abstract') or '', 'Описание слоя не содержит единиц')
        times = (leaf.findtext('{*}Dimension') or '').split(',')
        legend_params = {**frozen, 'SERVICE': 'WMS', 'VERSION': '1.3.0',
                         'REQUEST': 'GetLegendGraphic', 'LAYER': name, 'FORMAT': 'image/png'}
        with catalogue_phase(f'Легенда по умолчанию совпадает с легендой первого срока — {layer}, срок {min(times)}'):
            self.assertEqual(self.get(legend_params).content,
                             self.get({**legend_params, 'TIME': min(times)}).content)

        observations = []
        for time in times:
            selection = f'{layer}, срок {time}'
            with catalogue_phase(f'Отображение GetMap — {selection}'):
                geographic = leaf.find('{*}EX_GeographicBoundingBox')
                assert geographic is not None, 'Слой не объявляет географический охват'
                x = (float(geographic.findtext('{*}westBoundLongitude') or 'nan') + float(geographic.findtext('{*}eastBoundLongitude') or 'nan')) / 2
                y = (float(geographic.findtext('{*}southBoundLatitude') or 'nan') + float(geographic.findtext('{*}northBoundLatitude') or 'nan')) / 2
                params = {**frozen, 'SERVICE': 'WMS', 'VERSION': '1.3.0', 'REQUEST': 'GetMap',
                          'LAYERS': name, 'STYLES': '', 'TIME': time, 'CRS': 'EPSG:4326',
                          'BBOX': f'{y-.01},{x-.01},{y+.01},{x+.01}', 'WIDTH': '3', 'HEIGHT': '3', 'FORMAT': 'image/png'}
                mapped = self.get(params).content
                image = Image.open(io.BytesIO(mapped)).convert('RGBA')
                pixel = image.getpixel((1, 1))
                assert isinstance(pixel, tuple), 'Пиксель GetMap должен содержать каналы RGBA'
                self.assertGreater(pixel[3], 0, 'Центральный пиксель внутри охвата прозрачен')
            with catalogue_phase(f'Значение поля, срок и интервал в GetFeatureInfo — {selection}'):
                info = self.get({**params, 'REQUEST': 'GetFeatureInfo', 'QUERY_LAYERS': name,
                                 'INFO_FORMAT': 'text/plain', 'I': '1', 'J': '1'}).text
                value = re.search(r'GRAY_INDEX\s*=\s*([^\s]+)', info)
                assert value is not None, 'Отсутствует численное значение GRAY_INDEX'
                expected = (285 if x > 10 else 280) if title.startswith('Температура') else (
                    5 if title.startswith('Скорость') else 3 if title.startswith('Суммарные') else
                    101000 if title.startswith('Давление на уровне моря') else 100000)
                self.assertAlmostEqual(float(value[1]), expected, delta=.0001, msg='Численное значение поля')
                self.assertIn('Срок: ' + time, info)
                if title.startswith('Суммарные осадки'):
                    self.assertIn('Интервал: ', info)
                    self.assertEqual(len(times), 2, 'Один слой должен содержать оба срока накопления')
            with catalogue_phase(f'Формат PNG легенды — {selection}'):
                self.assertEqual(Image.open(io.BytesIO(self.get(legend_params).content)).format, 'PNG')
            observations.append({'title': title, 'name': name, 'time': time, 'identify': info,
                                 'params': params, 'map_sha256': hashlib.sha256(mapped).hexdigest()})
        return title, name, observations

    def test_full_catalogue_variants_and_growing_accumulation(self):
        height = {'typeOfLevel': 'heightAboveGround', 'level': 2}
        temperature = (280, height)
        shifted = (285, {**height, 'longitudeOfFirstGridPointInDegrees': 20,
                         'longitudeOfLastGridPointInDegrees': 50, 'iDirectionIncrementInDegrees': 10})
        rain = lambda end: (3, {'category': 1, 'number': 8, 'tablesVersion': 35,
                                'stepType': 'accum', 'startStep': 0, 'endStep': end})
        specs: list[tuple[float, dict]] = [temperature, shifted, (100000, {'category': 3, 'number': 0}), rain(3), rain(6),
                 (3, {'category': 2, 'number': 2, 'typeOfLevel': 'heightAboveGround', 'level': 10}),
                 (4, {'category': 2, 'number': 3, 'typeOfLevel': 'heightAboveGround', 'level': 10})]
        with catalogue_phase('Исходные варианты полей — модель WMS107-A'):
            self.publish('WMS107-A', specs)
        with catalogue_phase('Исходное давление на уровне моря — модель WMS107-B'):
            self.publish('WMS107-B', [(101000, {'category': 3, 'number': 1, 'typeOfLevel': 'meanSea', 'level': 0})])
        with catalogue_phase('Состав исходного каталога — модели WMS107-A и WMS107-B'):
            models, frozen = self.catalogue()
            self.assertEqual(len(models['WMS107-A']), 5, 'WMS107-A должна содержать две сетки, давление, осадки и скорость ветра')
            self.assertEqual(len(models['WMS107-B']), 1, 'WMS107-B должна содержать один слой давления')
        names = {}
        observations = []
        for model in ('WMS107-A', 'WMS107-B'):
            for leaf in models[model]:
                title, name, layer_observations = self.check_catalogue_leaf(model, leaf, frozen)
                names[title] = name
                observations.extend(layer_observations)
        with catalogue_phase('Производный слой и различение сеток — модель WMS107-A'):
            self.assertTrue(any(title.startswith('Скорость ветра на высоте 10 м') for title in names),
                            'Отсутствует производный слой скорости ветра на высоте 10 м')
            temperatures = [title for title in names if title.startswith('Температура на высоте 2 м')]
            self.assertEqual(len(temperatures), 2, 'Ожидаются два слоя температуры на высоте 2 м')
            self.assertTrue(all('сетка' in title for title in temperatures), f'Варианты сеток не подписаны: {temperatures}')

        with catalogue_phase('Устойчивость имён слоёв при переименовании показателя — модель WMS107-A'):
            self.publish('WMS107-A', specs, rename='Переименованный показатель')
            renamed, _ = self.catalogue()
            self.assertEqual({leaf.findtext('{*}Name') for leaf in renamed['WMS107-A']}, set(names.values()) -
                             {leaf.findtext('{*}Name') for leaf in models['WMS107-B']})
        with catalogue_phase('Устойчивость имён слоёв в новом расчёте — модель WMS107-A, 2026-10-22'):
            newer = [(value, {**keys, 'dataDate': 20261022}) for value, keys in specs]
            self.publish('WMS107-A', newer)
            latest, _ = self.catalogue()
            self.assertEqual({leaf.findtext('{*}Name') for leaf in latest['WMS107-A']},
                             {leaf.findtext('{*}Name') for leaf in renamed['WMS107-A']})
        with catalogue_phase('Одно новое имя слоя при добавлении показателя — модель WMS107-A, 2026-10-22'):
            changed = [(281, {**height, 'number': 6, 'dataDate': 20261022})]
            self.publish('WMS107-A', newer + changed)
            changed_models, _ = self.catalogue()
            new_names = {leaf.findtext('{*}Name') for leaf in changed_models['WMS107-A']} - {
                leaf.findtext('{*}Name') for leaf in latest['WMS107-A']}
            self.assertEqual(len(new_names), 1, f'Добавленные имена слоёв: {new_names}')

        with catalogue_phase('Разные правила накопления дают разные слои — модель WMS107-D, осадки 0–3 ч'):
            different_rule = (3, {**rain(3)[1], 'typeOfTimeIncrement': 3})
            self.publish('WMS107-D', [rain(3), different_rule])
            distinct, _ = self.catalogue()
            self.assertEqual(len(distinct['WMS107-D']), 2, 'Ожидаются два слоя осадков')
            self.assertEqual(len({leaf.findtext('{*}Name') for leaf in distinct['WMS107-D']}), 2,
                             'Слои с разными правилами должны иметь разные имена')
        with catalogue_phase('Прежняя и текущая схемы интервалов дают один слой — модель WMS107-E, осадки 0–3 и 0–6 ч'):
            self.publish('WMS107-E', [rain(3), rain(6)], legacy_intervals=(0,))
            mixed, mixed_frozen = self.catalogue()
            self.assertEqual(len(mixed['WMS107-E']), 1, 'Ожидается один слой осадков')
            mixed_leaf = mixed['WMS107-E'][0]
            mixed_name = mixed_leaf.findtext('{*}Name')
            mixed_dimension = mixed_leaf.findtext('{*}Dimension')
            mixed_times = (mixed_dimension or '').split(',')
            self.assertEqual(len(mixed_times), 2, f'Сроки слоя {mixed_name}: {mixed_times}')
        for time in mixed_times:
            with catalogue_phase(f'Карта осадков со смешанными интервалами — модель WMS107-E, слой {mixed_name}, срок {time}'):
                self.get({**mixed_frozen, 'SERVICE': 'WMS', 'VERSION': '1.3.0', 'REQUEST': 'GetMap',
                          'LAYERS': mixed_name, 'STYLES': '', 'TIME': time, 'CRS': 'EPSG:4326',
                          'BBOX': '-.01,-.01,.01,.01', 'WIDTH': '3', 'HEIGHT': '3', 'FORMAT': 'image/png'})
        with catalogue_phase(f'Обновление осадков сохраняет слой и сроки — модель WMS107-E, слой {mixed_name}, сроки {mixed_times}'):
            self.refresh_delivery('WMS107-E', 2)
            refreshed, refreshed_frozen = self.catalogue()
            self.assertNotEqual(refreshed_frozen, mixed_frozen, 'Успешное обновление должно сменить снимок каталога')
            self.assertEqual(len(refreshed['WMS107-E']), 1, 'После обновления ожидается один слой осадков')
            self.assertEqual(refreshed['WMS107-E'][0].findtext('{*}Name'), mixed_name, 'Имя слоя изменилось')
            self.assertEqual(refreshed['WMS107-E'][0].findtext('{*}Dimension'), mixed_dimension, 'Сроки слоя изменились')

        with catalogue_phase('Отказ неоднозначной публикации — модель WMS107-F, температура 2 м, таблицы GRIB 34 и 35'):
            self.publish('WMS107-F', [temperature])
            before_ambiguous, before_frozen = self.catalogue()
            from test_field_nodata import temperature_frame
            self.delivery = Path('/evidence') / ('ambiguous-' + uuid.uuid4().hex + '.grib2')
            self.delivery.write_bytes(b''.join(temperature_frame([280] * 12, **height, tablesVersion=version)
                                               for version in (34, 35)))
            self.refresh_delivery('WMS107-F', 2, success=False)
            after_ambiguous, after_frozen = self.catalogue()
            self.assertEqual(after_frozen, before_frozen, 'Неоднозначная публикация заменила снимок каталога')
            self.assertEqual([leaf.findtext('{*}Name') for leaf in after_ambiguous['WMS107-F']],
                             [leaf.findtext('{*}Name') for leaf in before_ambiguous['WMS107-F']], 'Изменились имена слоёв')

        listing = {model: [{'name': leaf.findtext('{*}Name'), 'title': leaf.findtext('{*}Title'),
                            'times': leaf.findtext('{*}Dimension')} for leaf in leaves]
                   for model, leaves in after_ambiguous.items()}
        Path('/evidence/common-catalogue.json').write_text(json.dumps({'status': 'passed',
            'snapshot': after_frozen, 'catalogue': listing, 'observations': observations}, ensure_ascii=False, indent=2))

    def pressure_revision(self):
        from publication.domain import database
        with database() as cursor:
            cursor.execute("SELECT manifest_path,manifest_sha256 FROM app.revisions WHERE run LIKE 'WMS107-B/%'")
            row = cursor.fetchone()
        assert row is not None
        return row

    def pressure_assets(self):
        from publication import revisions
        from publication.domain import ROOT, load_manifest_metadata
        row = self.pressure_revision()
        revision = revisions.load_revision(row['manifest_path'], row['manifest_sha256'])
        entry, = revision['batches']
        batch = load_manifest_metadata(entry['manifest_path'], entry['manifest_sha256'])
        return [ROOT / path for path in batch['assets']]

    @contextmanager
    def temporarily_missing(self, asset):
        backup = asset.with_name(asset.name + '.hidden-for-test')
        asset.rename(backup)
        try:
            yield
        finally:
            backup.rename(asset)

    @unittest.skipUnless(os.environ.get('T107_RESTART') == '1', 'requires a cold API after catalogue preparation')
    def test_map_survives_unrelated_batch_damage(self):
        saved = json.loads(Path('/evidence/common-catalogue.json').read_bytes())
        observation = saved['observations'][0]
        asset = next(path for path in self.pressure_assets() if path.suffix == '.tif')
        with self.temporarily_missing(asset):
            mapped = self.get(observation['params'])
            self.assertEqual(mapped.headers['Content-Type'], 'image/png')
            self.assertEqual(hashlib.sha256(mapped.content).hexdigest(), observation['map_sha256'])

    @unittest.skipUnless(os.environ.get('T107_RESTART') == '1', 'requires a cold API after catalogue preparation')
    def test_map_rejects_selected_batch_damage(self):
        saved = json.loads(Path('/evidence/common-catalogue.json').read_bytes())
        name = saved['catalogue']['WMS107-B'][0]['name']
        observation = next(row for row in saved['observations'] if row['name'] == name)
        params = observation['params']
        self.assertEqual(hashlib.sha256(self.get(params).content).hexdigest(), observation['map_sha256'])
        asset = next(path for path in self.pressure_assets() if '.zarr/' in path.as_posix() and path.name[0].isdigit())
        with self.temporarily_missing(asset):
            self.assertEqual(self.get(params, expected=503).json()['code'], 'Unavailable')

    @unittest.skipUnless(os.environ.get('T107_RESTART') == '1', 'requires prepared catalogue evidence')
    def test_map_rejects_snapshot_manifest_damage(self):
        from publication.domain import ROOT
        saved = json.loads(Path('/evidence/common-catalogue.json').read_bytes())
        params = saved['observations'][0]['params']
        self.get(params)
        row = self.pressure_revision()
        revision_file = ROOT / row['manifest_path']
        from publication import revisions
        revision = revisions.load_revision(row['manifest_path'], row['manifest_sha256'])
        entry, = revision['batches']
        self.get(saved['snapshot'])
        with self.temporarily_missing(ROOT / entry['manifest_path']):
            self.assertEqual(self.get(saved['snapshot'], expected=503).json()['code'], 'Unavailable')
        with self.temporarily_missing(revision_file):
            self.assertEqual(self.get(params, expected=503).json()['code'], 'Unavailable')
            self.assertEqual(self.get(saved['snapshot'], expected=503).json()['code'], 'Unavailable')
        self.get(saved['snapshot'])

    @unittest.skipUnless(os.environ.get('T107_RESTART') == '1', 'read-only phase after restart')
    def test_catalogue_restart(self):
        saved = json.loads(Path('/evidence/common-catalogue.json').read_bytes())
        self.assertEqual(saved['status'], 'passed')
        root = ET.fromstring(self.get(saved['snapshot']).content)
        for model, leaves in saved['catalogue'].items():
            folder = root.find(f".//{{*}}Layer[{{*}}Title='{model}']")
            assert folder is not None
            self.assertEqual([{'name': leaf.findtext('{*}Name'), 'title': leaf.findtext('{*}Title'),
                              'times': leaf.findtext('{*}Dimension')} for leaf in folder.findall('{*}Layer')], leaves)
        for observation in saved['observations']:
            self.assertEqual(hashlib.sha256(self.get(observation['params']).content).hexdigest(), observation['map_sha256'])
        Path('/evidence/common-catalogue-restart.json').write_text(json.dumps({'status': 'passed',
            'models': len(saved['catalogue']), 'maps': len(saved['observations'])}))
