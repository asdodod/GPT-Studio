// Generate a fixed edit-mode recipe. This module never evaluates content from an asset.
export function toolboxMeshImportCode({ asset_id, max_meshes = 300 } = {}) {
  const assetId = String(asset_id || '');
  if (!/^\d+$/.test(assetId) || !Number.isSafeInteger(Number(assetId)) || Number(assetId) < 1) throw new Error('A positive safe integer asset_id is required');
  if (!Number.isInteger(max_meshes) || max_meshes < 1 || max_meshes > 500) throw new Error('max_meshes must be between 1 and 500');
  return `-- GPT Studio: reconstruct geometry only; execute in Studio EDIT mode.
assert(not game:GetService("RunService"):IsRunning(), "Stop playtest before importing a Toolbox asset")
local service = game:GetService("AssetService")
local settingOk, settingValue = pcall(function() return service.AllowInsertFreeAssets end)
local setting = "unknown"
if settingOk and type(settingValue) == "boolean" then setting = settingValue and "enabled" or "disabled" end
local loaded, raw = pcall(function() return service:LoadAssetAsync(${assetId}) end)
if not loaded or not raw then
  local message = loaded and "AssetService returned no model" or tostring(raw)
  local denied = string.find(string.lower(message), "not authorized", 1, true) or string.find(string.lower(message), "not permitted", 1, true) or string.find(string.lower(message), "403", 1, true)
  local nextStep = "Check the asset ID and original error. Do not claim an import succeeded."
  if denied then
    if setting == "enabled" then
      nextStep = "Third-party loading is enabled; verify this asset's availability and ownership/sharing. Choose an eligible owned or public free candidate."
    else
      nextStep = "Ask the user to check Roblox Studio Experience Settings > Security > Allow Loading Third Party Assets. Its current state may be unreadable to MCP; unknown does not mean disabled. Public search results alone do not grant LoadAssetAsync access. If already enabled, check the asset's availability/ownership/sharing. Do not repeat a batch of denied imports or change security settings automatically."
    end
  end
  return game:GetService("HttpService"):JSONEncode({status="asset_load_failed", reason=denied and "access_denied" or "load_error", assetId="${assetId}", loader="AssetService.LoadAssetAsync", thirdPartyLoading=setting, originalError=string.sub(message,1,1200), nextStep=nextStep, inserted=false, documentation="https://create.roblox.com/docs/reference/engine/classes/AssetService#AllowInsertFreeAssets"})
end
if raw.Parent ~= nil then raw:Destroy(); error("Asset must be unparented before inspection") end
local clean = Instance.new("Model")
clean.Name = "Geometry_${assetId}"
local accepted, legacyCount, rejected, scriptCount = 0, 0, {}, 0
local ok, failure = pcall(function()
  local items = raw:GetDescendants()
  assert(#items <= 5000, "Asset tree exceeds the import budget")
  table.insert(items, 1, raw)
  local origin = CFrame.new()
  if raw:IsA("Model") or raw:IsA("BasePart") then origin = raw:GetPivot() end
  for _, source in ipairs(items) do
    local legacy = nil
    if source.ClassName == "Part" then
      local candidate = source:FindFirstChildOfClass("SpecialMesh")
      if candidate and candidate.MeshType == Enum.MeshType.FileMesh and type(candidate.MeshId) == "string" and candidate.MeshId ~= "" then legacy = candidate end
    end
    if source.ClassName == "MeshPart" or legacy then
      accepted = accepted + 1
      assert(accepted <= ${max_meshes}, "Asset has too many mesh visuals")
      assert(source.Size.X > 0 and source.Size.Y > 0 and source.Size.Z > 0, "Invalid mesh dimensions")
      assert(source.Size.X <= 4096 and source.Size.Y <= 4096 and source.Size.Z <= 4096, "Mesh is too large")
      local part = Instance.new(legacy and "Part" or "MeshPart")
      part.Parent = clean
      -- ApplyMesh copies mesh/physics data, not descendants, scripts or instance metadata.
      if legacy then
        legacyCount = legacyCount + 1
        local mesh = Instance.new("SpecialMesh")
        mesh.MeshType = Enum.MeshType.FileMesh
        for _, property in ipairs({"MeshId", "TextureId", "Scale", "Offset", "VertexColor"}) do mesh[property] = legacy[property] end
        mesh.Parent = part
      else part:ApplyMesh(source) end
      part.Name = "Mesh_" .. tostring(accepted)
      for _, property in ipairs({"Size", "Color", "Material", "MaterialVariant", "Transparency", "Reflectance", "TextureID", "DoubleSided"}) do
        pcall(function() part[property] = source[property] end)
      end
      part.CFrame = origin:ToObjectSpace(source.CFrame)
      part.Anchored = true; part.CanCollide = false; part.CanTouch = false; part.CanQuery = true
      local appearance = source:FindFirstChildOfClass("SurfaceAppearance")
      if appearance and not legacy then
        local visual = Instance.new("SurfaceAppearance")
        for _, property in ipairs({"ColorMap", "NormalMap", "MetalnessMap", "RoughnessMap", "AlphaMode", "Color"}) do
          pcall(function() visual[property] = appearance[property] end)
        end
        visual.Parent = part
      end
    elseif source.ClassName ~= "Model" and source.ClassName ~= "Folder" and source.ClassName ~= "SurfaceAppearance" and not (source.ClassName == "SpecialMesh" and source.MeshType == Enum.MeshType.FileMesh) then
      rejected[source.ClassName] = (rejected[source.ClassName] or 0) + 1
      if source:IsA("LuaSourceContainer") then scriptCount = scriptCount + 1 end
    end
  end
  assert(accepted > 0, "Asset has no MeshParts or legacy FileMeshes; no raw model was inserted")
  for _, item in ipairs(clean:GetDescendants()) do
    local legacyPart = item.ClassName == "Part" and item:FindFirstChildOfClass("SpecialMesh")
    assert(item.ClassName == "MeshPart" or item.ClassName == "SurfaceAppearance" or (item.ClassName == "SpecialMesh" and item.MeshType == Enum.MeshType.FileMesh) or (legacyPart and legacyPart.MeshType == Enum.MeshType.FileMesh), "Unexpected instance in reconstructed geometry")
  end
end)
raw:Destroy()
if not ok then clean:Destroy(); error(tostring(failure)) end
local folder = Instance.new("Folder")
folder.Name = "GPTStudioGeometry_" .. game:GetService("HttpService"):GenerateGUID(false)
folder:SetAttribute("GPTStudioOwned", true)
clean:SetAttribute("ToolboxAssetId", "${assetId}")
clean:SetAttribute("GeometryOnly", true)
clean.Parent = folder
folder.Parent = game:GetService("ServerStorage")
return game:GetService("HttpService"):JSONEncode({path=folder:GetFullName() .. "." .. clean.Name, meshParts=accepted-legacyCount, legacyFileMeshes=legacyCount, reconstructedMeshes=accepted, discardedClasses=rejected, discardedScripts=scriptCount, status="staged_geometry_only", note="Inspect scale, materials and rights before scene placement. Legacy FileMesh uses fresh Part+SpecialMesh preserving Scale/Offset/TextureId. No original scripts, attributes, tags or package links copied. Primitive-only components are omitted; reject incomplete candidates rather than calling them complete models."})
`;
}
