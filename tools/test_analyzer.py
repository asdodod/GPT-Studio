import importlib.util, json, tempfile, unittest
from pathlib import Path
spec = importlib.util.spec_from_file_location('analyzer', Path(__file__).with_name('analyze_rbxlx.py'))
analyzer = importlib.util.module_from_spec(spec); spec.loader.exec_module(analyzer)
study_spec = importlib.util.spec_from_file_location('study', Path(__file__).with_name('study_reference_structure.py'))
study = importlib.util.module_from_spec(study_spec); study_spec.loader.exec_module(study)
light_spec = importlib.util.spec_from_file_location('lighting', Path(__file__).with_name('study_lighting_reference.py'))
lighting = importlib.util.module_from_spec(light_spec); light_spec.loader.exec_module(lighting)
TEST_ROOT = Path(__file__).resolve().parents[1] / '.data' / 'tests'
TEST_ROOT.mkdir(parents=True, exist_ok=True)

class ReferenceTest(unittest.TestCase):
    def test_nested_properties_and_private_assets(self):
        xml = '''<roblox><Item class="Workspace"><Properties/><Item class="Part"><Properties><token name="Material">816</token><Vector3 name="size"><X>1</X><Y>2</Y><Z>3</Z></Vector3><Color3uint8 name="Color3uint8">4286611584</Color3uint8></Properties><Item class="Texture"><Properties><Content name="Texture"><url>rbxassetid://PRIVATE</url></Content><float name="StudsPerTileU">12</float></Properties></Item></Item><Item class="ModuleScript"><Properties><ProtectedString name="Source">do_not_copy_code()</ProtectedString></Properties></Item></Item></roblox>'''
        with tempfile.TemporaryDirectory(dir=TEST_ROOT) as folder:
            assert Path(folder).resolve().is_relative_to(TEST_ROOT.resolve())
            file = Path(folder)/'test.rbxlx'; file.write_text(xml)
            report = analyzer.analyze(file)
            self.assertEqual(report['instance_count'], 4)
            self.assertEqual(report['assets']['Texture']['unique'], 1)
            self.assertEqual(report['material_tokens'][0]['value'], '816')
            self.assertEqual(report['part_size_summary']['median_sorted_dimensions_studs'], [1, 2, 3])
            self.assertNotIn('PRIVATE', str(report)); self.assertNotIn('do_not_copy_code', str(report))
    def test_entity_input_rejected(self):
        with tempfile.TemporaryDirectory(dir=TEST_ROOT) as folder:
            assert Path(folder).resolve().is_relative_to(TEST_ROOT.resolve())
            file = Path(folder)/'test.rbxlx'; file.write_text('<!DOCTYPE roblox><roblox/>')
            with self.assertRaises(ValueError): analyzer.analyze(file)
            with self.assertRaises(ValueError): study.study(file)

    def test_structure_study_respects_scopes_nesting_and_surface_relationships(self):
        xml = '''<roblox><Item class="Workspace"><Properties/>
        <Item class="Model"><Properties><string name="Name">PRIVATE_PARENT</string></Properties>
          <Item class="Model"><Properties><string name="Name">PRIVATE_CHILD</string></Properties>
            <Item class="Part"><Properties><token name="Material">816</token></Properties>
              <Item class="SpecialMesh"><Properties><token name="MeshType">5</token><Content name="MeshId"><url>rbxassetid://PRIVATE_MESH</url></Content></Properties></Item>
              <Item class="Decal"><Properties><Content name="Texture"><url>rbxassetid://PRIVATE_TEXTURE</url></Content></Properties></Item>
              <Item class="ModuleScript"><Properties><ProtectedString name="Source">PRIVATE_CODE()</ProtectedString></Properties></Item>
            </Item>
          </Item>
          <Item class="MeshPart"><Properties><Content name="MeshId"><url>rbxassetid://PRIVATE_MESH</url></Content></Properties>
            <Item class="SurfaceAppearance"><Properties><Content name="NormalMap"><url>rbxassetid://PRIVATE_NORMAL</url></Content></Properties></Item>
          </Item>
        </Item></Item>
        <Item class="ServerStorage"><Properties/><Item class="Model"><Properties/><Item class="MeshPart"><Properties/></Item></Item></Item>
        </roblox>'''
        with tempfile.TemporaryDirectory(dir=TEST_ROOT) as folder:
            file = Path(folder)/'fixture.rbxlx'; file.write_text(xml)
            report = study.study(file)
            self.assertEqual(report['workspace_models']['nonempty_count'], 2)
            self.assertEqual(report['workspace_models']['composition']['contains_meshpart_or_external_file_mesh'], 2)
            self.assertEqual(report['workspace_models']['median_descendant_geometry'], 1.5)
            self.assertEqual(report['workspace_models']['max_model_nesting'], 1)
            self.assertEqual(report['scopes']['ServerStorage']['MeshPart'], 1)
            surface = report['workspace_geometry_surface_treatment']
            self.assertEqual(surface['measured_geometry'], 2)
            self.assertEqual(surface['with_attached_texture_or_decal'], 1)
            self.assertEqual(surface['with_surface_appearance_maps'], 1)
            self.assertEqual(report['mesh_reference_repetition_all_scopes'], {'references': 2, 'distinct_values': 1, 'references_to_reused_values': 2, 'most_reused_reference_count': 2})
            serialized = json.dumps(report)
            self.assertNotIn('PRIVATE', serialized)
            self.assertNotIn('rbxassetid', serialized)

    def test_lighting_study_distinguishes_direct_effects_and_workspace_sources(self):
        xml = '''<roblox><Item class="Lighting"><Properties><float name="Brightness">3</float><float name="ExposureCompensation">-1</float></Properties>
        <Item class="ColorCorrectionEffect"><Properties><bool name="Enabled">false</bool><float name="Contrast">1</float></Properties></Item></Item>
        <Item class="ServerStorage"><Properties/><Item class="Atmosphere"><Properties/></Item><Item class="PointLight"><Properties><float name="Brightness">999</float></Properties></Item></Item>
        <Item class="Workspace"><Properties/><Item class="Part"><Properties><string name="Name">PRIVATE</string></Properties><Item class="PointLight"><Properties><bool name="Enabled">true</bool><float name="Brightness">2</float><float name="Range">30</float></Properties></Item><Item class="Script"><Properties><ProtectedString name="Source">PRIVATE_CODE()</ProtectedString></Properties></Item></Item></Item></roblox>'''
        with tempfile.TemporaryDirectory(dir=TEST_ROOT) as folder:
            file = Path(folder)/'fixture.rbxlx'; file.write_text(xml)
            report = lighting.study(file)
            self.assertEqual(report['lighting_service']['ExposureCompensation'], -1)
            self.assertEqual(report['direct_lighting_effects'][0]['properties']['Enabled'], False)
            self.assertEqual(report['effects_elsewhere_not_assumed_active'], {'Atmosphere': 1})
            sources = report['workspace_light_properties']['PointLight']
            self.assertEqual(sources['count'], 1)
            self.assertEqual(sources['Brightness']['median'], 2)
            self.assertNotIn('PRIVATE', json.dumps(report))
            file.write_text(' '*70000 + '<!DOCTYPE roblox><roblox/>')
            with self.assertRaises(ValueError): lighting.study(file)

if __name__ == '__main__': unittest.main()
