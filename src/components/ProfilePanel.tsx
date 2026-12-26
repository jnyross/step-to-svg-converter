import React, { useState } from 'react';
import {
  Paper,
  Typography,
  Button,
  ButtonGroup,
  TextField,
  Slider,
  FormControl,
  InputLabel,
  Select,
  MenuItem,
  Card,
  CardContent,
  Divider,
  IconButton
} from '@mui/material';
import { 
  CropFree, 
  Add, 
  Remove,
  Visibility,
  VisibilityOff 
} from '@mui/icons-material';
import { BoundingBox, ExtractedProfile, ProfileConfig } from '../types';
import { generateSvgPath } from '../utils/svgExporter';

interface ProfilePanelProps {
  config: ProfileConfig;
  onConfigChange: (config: ProfileConfig) => void;
  boundingBox: BoundingBox;
  profile?: ExtractedProfile;
  disabled?: boolean;
  onExtractProfile: () => void;
  showCuttingPlane: boolean;
  onToggleCuttingPlane: () => void;
}

const ProfilePanel: React.FC<ProfilePanelProps> = ({
  config,
  onConfigChange,
  boundingBox,
  profile,
  disabled,
  onExtractProfile,
  showCuttingPlane,
  onToggleCuttingPlane
}) => {
  const [customNormal, setCustomNormal] = useState({ x: 0, y: 1, z: 0 });

  const handlePlaneTypeChange = (planeType: ProfileConfig['planeType']) => {
    const { center } = boundingBox;
    const planes = {
      XY: { normal: { x: 0, y: 0, z: 1 }, position: center.z },
      XZ: { normal: { x: 0, y: 1, z: 0 }, position: center.y },
      YZ: { normal: { x: 1, y: 0, z: 0 }, position: center.x },
      CUSTOM: { normal: customNormal, position: 0 }
    };
    onConfigChange({ ...config, planeType, ...planes[planeType] });
  };

  const handlePositionChange = (position: number) => {
    onConfigChange({
      ...config,
      position
    });
  };

  const getPositionRange = () => {
    switch (config.planeType) {
      case 'XY':
        return { min: boundingBox.min.z, max: boundingBox.max.z };
      case 'XZ':
        return { min: boundingBox.min.y, max: boundingBox.max.y };
      case 'YZ':
        return { min: boundingBox.min.x, max: boundingBox.max.x };
      default: {
        const { x, y, z } = boundingBox.dimensions;
        const radius = Math.hypot(x, y, z) / 2;
        return { min: -radius, max: radius };
      }
    }
  };

  const positionRange = getPositionRange();
  const formatPosition = (n: number) => n.toFixed(6).replace(/(\.\d*?[1-9]|\.0)0+$/, '$1');

  return (
    <Paper data-testid="profile-panel" style={{ padding: 16, height: '100%', overflow: 'auto' }}>
      <Typography variant="h6" gutterBottom>
        Profile Selection
      </Typography>
      
      <div style={{ marginBottom: 24 }}>
        <Typography variant="subtitle2" gutterBottom>
          Cutting Plane Orientation
        </Typography>
        <ButtonGroup variant="outlined" fullWidth disabled={disabled}>
          <Button
            variant={config.planeType === 'XY' ? 'contained' : 'outlined'}
            onClick={() => handlePlaneTypeChange('XY')}
            style={{ minWidth: 40, height: 40 }}
          >
            XY
          </Button>
          <Button
            variant={config.planeType === 'XZ' ? 'contained' : 'outlined'}
            onClick={() => handlePlaneTypeChange('XZ')}
            style={{ minWidth: 40, height: 40 }}
          >
            XZ
          </Button>
          <Button
            variant={config.planeType === 'YZ' ? 'contained' : 'outlined'}
            onClick={() => handlePlaneTypeChange('YZ')}
            style={{ minWidth: 40, height: 40 }}
          >
            YZ
          </Button>
          <Button
            variant={config.planeType === 'CUSTOM' ? 'contained' : 'outlined'}
            aria-label="Custom plane"
            onClick={() => handlePlaneTypeChange('CUSTOM')}
            style={{ minWidth: 40, height: 40 }}
          >
            <CropFree />
          </Button>
        </ButtonGroup>
      </div>

      {config.planeType === 'CUSTOM' && (
        <div style={{ marginBottom: 24 }}>
          <Typography variant="subtitle2" gutterBottom>
            Custom Normal Vector
          </Typography>
          <div style={{ display: 'flex', gap: 8 }}>
            {(['x', 'y', 'z'] as const).map(axis => (
              <TextField
                key={axis}
                disabled={disabled}
                label={axis.toUpperCase()}
                type="number"
                size="small"
                value={Number.isFinite(customNormal[axis]) ? customNormal[axis] : ''}
                onChange={e => {
                  const normal = { ...customNormal, [axis]: parseFloat(e.target.value) };
                  setCustomNormal(normal);
                  onConfigChange({ ...config, normal });
                }}
                inputProps={{ step: 0.1 }}
              />
            ))}
          </div>
        </div>
      )}

      <div style={{ marginBottom: 24 }}>
        <Typography variant="subtitle2" gutterBottom>
          {config.planeType === 'CUSTOM' ? 'Offset from center' : 'Position'} ({formatPosition(positionRange.min)} to {formatPosition(positionRange.max)} mm)
        </Typography>
        
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 16 }}>
          <IconButton
            disabled={disabled}
            onClick={() => handlePositionChange(config.position - 10)}
            size="small"
          >
            <Remove />
          </IconButton>
          <TextField
            disabled={disabled}
            type="number"
            size="small"
            value={Number.isFinite(config.position) ? config.position : ''}
            onChange={(e) => handlePositionChange(parseFloat(e.target.value))}
            inputProps={{ 
              'aria-label': 'Plane position (mm)',
              step: 0.001,
              min: positionRange.min,
              max: positionRange.max
            }}
            style={{ width: 120 }}
          />
          <IconButton
            disabled={disabled}
            onClick={() => handlePositionChange(config.position + 10)}
            size="small"
          >
            <Add />
          </IconButton>
        </div>
        
        <Slider
          disabled={disabled}
          aria-label="Plane coordinate"
          value={Number.isFinite(config.position) ? config.position : positionRange.min}
          onChange={(_, value) => handlePositionChange(value as number)}
          min={positionRange.min}
          max={positionRange.max}
          step={0.001}
          valueLabelDisplay="auto"
          valueLabelFormat={(value) => `${value.toFixed(3)}mm`}
        />
      </div>

      <Divider style={{ marginTop: 16, marginBottom: 16 }} />

      <div style={{ marginBottom: 24 }}>
        <Typography variant="subtitle2" gutterBottom>
          Extraction Settings
        </Typography>
        
        <TextField
          disabled={disabled}
          label="Tolerance (mm)"
          type="number"
          size="small"
          fullWidth
          value={Number.isFinite(config.tolerance) ? config.tolerance : ''}
          onChange={(e) => onConfigChange({
            ...config,
            tolerance: parseFloat(e.target.value)
          })}
          inputProps={{ step: 0.001, min: 0.001, max: 1 }}
          style={{ marginBottom: 16 }}
        />
        
        <FormControl disabled={disabled} fullWidth size="small">
          <InputLabel>Simplification</InputLabel>
          <Select
            label="Simplification"
            value={config.simplification ? 'true' : 'false'}
            onChange={(e) => onConfigChange({
              ...config,
              simplification: e.target.value === 'true'
            })}
          >
            <MenuItem value="true">Enabled</MenuItem>
            <MenuItem value="false">Disabled</MenuItem>
          </Select>
        </FormControl>
      </div>

      <div style={{ marginBottom: 24 }}>
        <Button
          variant="outlined"
          fullWidth
          startIcon={showCuttingPlane ? <VisibilityOff /> : <Visibility />}
          onClick={onToggleCuttingPlane}
        >
          {showCuttingPlane ? 'Hide' : 'Show'} Cutting Plane
        </Button>
      </div>

      <Card style={{ marginBottom: 24 }}>
        <CardContent>
          <Typography variant="subtitle2" gutterBottom>
            2D Profile Preview
          </Typography>
          {profile ? <ProfilePreview profile={profile} /> : (
            <Typography variant="body2">Extract the current section to preview its guides.</Typography>
          )}
        </CardContent>
      </Card>

      <Button
        variant="contained"
        fullWidth
        onClick={onExtractProfile}
        disabled={disabled}
      >
        Extract Profile
      </Button>
    </Paper>
  );
};

function ProfilePreview({ profile }: { profile: ExtractedProfile }) {
  const { min, max, dimensions } = profile.boundingBox;
  const { x, y } = dimensions;
  const pad = Math.max(x, y) * 0.04;
  return (
    <div data-testid="profile-preview">
      <svg width="100%" height="160" role="img" aria-label="Extracted section guides"
        viewBox={`${min.x - pad} ${-max.y - pad} ${x + 2 * pad} ${y + 2 * pad}`}>
        <g transform="scale(1 -1)" fill="none" stroke="#0000FF">
          {profile.curves.map((curve, i) => (
            <path key={i} d={generateSvgPath(curve, 6)} vectorEffect="non-scaling-stroke" />
          ))}
        </g>
      </svg>
      <Typography variant="body2">{x.toFixed(3)} × {y.toFixed(3)} mm</Typography>
      <Typography variant="body2">
        Area {profile.area.toFixed(3)} mm² · Length {profile.length.toFixed(3)} mm
      </Typography>
    </div>
  );
}

export default ProfilePanel;
