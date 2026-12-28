"""Bounded, context-free GeoServer descriptions for common WMS discovery."""

import time
import xml.etree.ElementTree as ET
from collections import OrderedDict
from threading import Lock

from publication import geoserver
from publication.domain import PublicationUnavailable
from publication.limited import WorkLimit

NS = '{http://www.opengis.net/wms}'
HREF = '{http://www.w3.org/1999/xlink}href'
DESCRIPTION_PROFILE = 'geoserver-2.27.0/common-wms-1'
DESCRIPTION_BYTES = 4 * 1024**2
DESCRIPTION_COUNT = 256
_descriptions: OrderedDict[tuple[str, ...], bytes] = OrderedDict()
_description_bytes = 0
_lock = Lock()
_builder = Lock()


def prepare(payload: bytes, gis: dict, layer_name: str, title: str, times: list[str]) -> ET.Element:
    root = ET.fromstring(payload)
    root.set('{http://www.w3.org/2001/XMLSchema-instance}schemaLocation',
             'http://www.opengis.net/wms https://schemas.opengis.net/wms/1.3.0/capabilities_1_3_0.xsd')
    for parent in root.iter():
        for node in list(parent):
            local = node.tag.split('}')[-1]
            if (local == 'CRS' and node.text not in ('EPSG:4326', 'EPSG:3857')
                    or local == 'BoundingBox' and node.get('CRS') not in ('EPSG:4326', 'EPSG:3857')
                    or local == 'Post'):
                parent.remove(node)
        if parent.tag == NS + 'Request':
            for node in list(parent):
                if node.tag.split('}')[-1] not in ('GetCapabilities', 'GetMap', 'GetFeatureInfo', 'GetLegendGraphic'):
                    parent.remove(node)
        if parent.tag in (NS + 'GetMap', NS + 'GetFeatureInfo', NS + 'GetLegendGraphic'):
            expected = 'text/plain' if parent.tag == NS + 'GetFeatureInfo' else 'image/png'
            for node in parent.findall(NS + 'Format'):
                if node.text != expected:
                    parent.remove(node)
    for node in root.iter():
        if node.tag == NS + 'Dimension' and node.get('name') == 'time':
            node.text = ','.join(times)
            node.set('default', times[0])
            node.set('nearestValue', '0')
        for key in node.attrib:
            if key.endswith('}href'):
                node.set(key, '')
        if node.tag == NS + 'Name' and node.text and node.text.split(':')[-1] == gis['coverage']:
            node.text = layer_name
        if node.tag == NS + 'Title' and node.text == gis['coverage']:
            node.text = title
    return root


def _validate_description(root: ET.Element, name: str) -> ET.Element:
    leaf = root.find(f'.//{NS}Layer[{NS}Name="{name}"]')
    operations = root.find(f'{NS}Capability/{NS}Request')
    if (root.tag != NS + 'WMS_Capabilities' or root.get('version') != '1.3.0'
            or root.find(NS + 'Service') is None or operations is None or leaf is None
            or not leaf.findtext(NS + 'Title') or leaf.find(f'{NS}Dimension[@name="time"]') is None):
        raise PublicationUnavailable('Incomplete WMS description')
    style = leaf.find(f'{NS}Style[{NS}Name="raster"]')
    legend = style.find(f'{NS}LegendURL/{NS}OnlineResource') if style is not None else None
    if legend is None or HREF not in legend.attrib:
        raise PublicationUnavailable('Incomplete WMS legend description')
    for operation, expected in (('GetCapabilities', None), ('GetMap', 'image/png'), ('GetFeatureInfo', 'text/plain')):
        node = operations.find(NS + operation)
        resource = node.find(f'{NS}DCPType/{NS}HTTP/{NS}Get/{NS}OnlineResource') if node is not None else None
        formats = [format_node.text for format_node in node.findall(NS + 'Format')] if node is not None else []
        if resource is None or HREF not in resource.attrib or not any(formats) or expected and expected not in formats:
            raise PublicationUnavailable('Incomplete WMS operation description')
    for node in list(operations):
        if node.tag.split('}')[-1] == 'GetLegendGraphic':
            operations.remove(node)
    return leaf


def bind(root: ET.Element, url: str, map_limit: int, scoped_layer: str | None = None):
    service = root.find(NS + 'Service')
    if service is not None:
        for name in ('MaxWidth', 'MaxHeight'):
            node = service.find(NS + name)
            if node is None:
                node = ET.SubElement(service, NS + name)
            node.text = str(map_limit)
    for node in root.iter():
        for key in node.attrib:
            if key.endswith('}href'):
                node.set(key, url)
    for layer in root.iter(NS + 'Layer'):
        layer_name = scoped_layer or layer.findtext(NS + 'Name')
        if layer_name is None:
            continue
        for legend in layer.findall(f'{NS}Style/{NS}LegendURL/{NS}OnlineResource'):
            legend.set(HREF, url + 'SERVICE=WMS&VERSION=1.3.0&REQUEST=GetLegendGraphic'
                       f'&LAYER={layer_name}&STYLE=raster&FORMAT=image/png')


def _cached_description(key: tuple[str, ...]) -> bytes | None:
    with _lock:
        payload = _descriptions.get(key)
        if payload is not None:
            _descriptions.move_to_end(key)
        return payload


def description(name: str, title: str, choices: list[dict], deadline: float) -> ET.Element:
    """Return a fresh tree. Only serialized, unbound descriptions are shared."""
    global _description_bytes
    manifest = choices[0]
    gis = manifest['gis']
    key = (DESCRIPTION_PROFILE, manifest['identity']['revision'], name, manifest['selection'])
    if time.time() >= deadline:
        raise WorkLimit(504)
    if (cached := _cached_description(key)) is not None:
        return ET.fromstring(cached)
    if not _builder.acquire(timeout=max(0, deadline - time.time())):
        raise WorkLimit(504)
    try:
        if (cached := _cached_description(key)) is not None:
            return ET.fromstring(cached)
        remaining = deadline - time.time()
        if remaining <= 0:
            raise WorkLimit(504)
        result = geoserver.wms(gis, {'SERVICE': 'WMS', 'VERSION': '1.3.0', 'REQUEST': 'GetCapabilities'},
                              seconds=min(20, remaining))
        times = sorted({item['identity']['valid_time'] for item in choices})
        try:
            root = prepare(result.content, gis, name, title, times)
        except ET.ParseError as error:
            raise PublicationUnavailable('Invalid WMS description') from error
        leaf = _validate_description(root, name)
        for node in leaf.findall(NS + 'Style/' + NS + 'Title'):
            node.text = title
        if time.time() >= deadline:
            raise WorkLimit(504)
        payload = ET.tostring(root, encoding='utf-8')
        if len(payload) <= DESCRIPTION_BYTES:
            with _lock:
                while (_description_bytes + len(payload) > DESCRIPTION_BYTES
                       or len(_descriptions) >= DESCRIPTION_COUNT):
                    _description_bytes -= len(_descriptions.popitem(last=False)[1])
                _descriptions[key] = payload
                _description_bytes += len(payload)
        return root
    finally:
        _builder.release()
