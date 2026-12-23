#!/usr/bin/env python3
"""Package only our adapter and shared local components, never the Codex extension."""
from pathlib import Path
from xml.sax.saxutils import escape
from zipfile import ZipFile, ZIP_DEFLATED
import json
from install import assets

HERE = Path(__file__).resolve().parent
INFO = json.loads((HERE/'package.json').read_text())
OUT = HERE/(INFO['name']+'.vsix')
TYPES = """<?xml version="1.0" encoding="utf-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="vsixmanifest" ContentType="text/xml"/>
<Default Extension="json" ContentType="application/json"/>
<Default Extension="md" ContentType="text/markdown"/>
<Default Extension="js" ContentType="application/javascript"/>
<Default Extension="mjs" ContentType="application/javascript"/>
<Default Extension="cjs" ContentType="application/javascript"/>
<Default Extension="css" ContentType="text/css"/>
<Default Extension="py" ContentType="text/plain"/>
</Types>"""
MANIFEST = f"""<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011">
<Metadata>
<Identity Language="zh-CN" Id="{INFO['name']}" Version="{INFO['version']}" Publisher="{INFO['publisher']}"/>
<DisplayName>{escape(INFO['displayName'])}</DisplayName>
<Description xml:space="preserve">{escape(INFO['description'])}</Description>
<Categories>Other</Categories>
<Properties><Property Id="Microsoft.VisualStudio.Code.Engine" Value="{INFO['engines']['vscode']}"/>
<Property Id="Microsoft.VisualStudio.Code.ExtensionKind" Value="ui"/></Properties>
</Metadata>
<Installation><InstallationTarget Id="Microsoft.VisualStudio.Code"/></Installation>
<Dependencies/>
<Assets><Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/>
<Asset Type="Microsoft.VisualStudio.Services.Content.Details" Path="extension/README.md" Addressable="true"/></Assets>
</PackageManifest>"""

if __name__ == '__main__':
    with ZipFile(OUT,'w',compression=ZIP_DEFLATED) as archive:
        archive.writestr('[Content_Types].xml',TYPES)
        archive.writestr('extension.vsixmanifest',MANIFEST)
        for name in ('package.json','extension.cjs','installer.cjs','README.md'):
            archive.write(HERE/name,'extension/'+name)
        for path,contents in assets().items():
            archive.writestr('extension/payload/'+path,contents)
    print(OUT)
