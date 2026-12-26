import React, { useState } from 'react';
import {
  Paper,
  Button,
  FormControl,
  InputLabel,
  Select,
  MenuItem,
  TextField,
  Typography,
  Chip,
  Alert
} from '@mui/material';
import {
  Download,
  Settings
} from '@mui/icons-material';
import { SvgExportConfig, DEFAULT_SVG_CONFIG, ExtractedProfile } from '../types';

interface ExportPanelProps {
  disabled?: boolean;
  config: SvgExportConfig;
  onConfigChange: (config: SvgExportConfig) => void;
  profiles: ExtractedProfile[];
  onExport: () => void;
  isExporting: boolean;
}

const ExportPanel: React.FC<ExportPanelProps> = ({
  disabled,
  config,
  onConfigChange,
  profiles,
  onExport,
  isExporting
}) => {
  const [showAdvanced, setShowAdvanced] = useState(false);

  const resetToDefaults = () => {
    onConfigChange(DEFAULT_SVG_CONFIG);
  };

  return (
    <Paper 
      sx={{ 
        p: 2, 
        minHeight: '80px',
        flexWrap: 'wrap',
        gap: 2,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between'
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
        <Typography variant="body1">
          {profiles.length} profile{profiles.length !== 1 ? 's' : ''} ready
        </Typography>
        
        <Typography variant="body2">Blue guides only. Verify dimensions and assign cuts separately.</Typography>
        {profiles.length > 0 && (
          <div style={{ display: 'flex', gap: 8 }}>
            {profiles.map((profile, index) => (
              <Chip
                key={profile.id}
                label={`Profile ${index + 1}`}
                size="small"
                variant="outlined"
              />
            ))}
          </div>
        )}
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
        <FormControl size="small" sx={{ minWidth: 120 }}>
          <InputLabel>Units</InputLabel>
          <Select
            value={config.units}
            label="Units"
            onChange={(e) => onConfigChange({
              ...config,
              units: e.target.value as 'mm' | 'inches'
            })}
          >
            <MenuItem value="mm">Millimeters</MenuItem>
            <MenuItem value="inches">Inches</MenuItem>
          </Select>
        </FormControl>

        <TextField
          label="Scale"
          type="number"
          size="small"
          value={Number.isFinite(config.scale) ? config.scale : ''}
          onChange={(e) => onConfigChange({
            ...config,
            scale: parseFloat(e.target.value)
          })}
          inputProps={{ step: 0.1, min: 0.1, max: 10 }}
          sx={{ width: '100px' }}
        />

        <Button
          variant="outlined"
          startIcon={<Settings />}
          onClick={() => setShowAdvanced(!showAdvanced)}
        >
          Settings
        </Button>

        <Button
          variant="contained"
          startIcon={<Download />}
          onClick={onExport}
          disabled={disabled || profiles.length === 0 || isExporting}
          sx={{ minWidth: '120px' }}
        >
          {isExporting ? 'Exporting...' : 'Export SVG'}
        </Button>
      </div>

      {/* Advanced Settings Dialog/Expansion */}
      {showAdvanced && (
        <Paper
          sx={{
            position: 'fixed',
            bottom: '90px',
            right: '16px',
            width: '400px',
            maxHeight: '500px',
            overflow: 'auto',
            zIndex: 1000,
            p: 2
          }}
        >
          <Typography variant="h6" gutterBottom>
            Export Settings
          </Typography>

          <div style={{ marginTop: 16 }}>
            <TextField
              label="Line Weight (mm)"
              type="number"
              size="small"
              fullWidth
              value={Number.isFinite(config.lineWeight) ? config.lineWeight : ''}
              onChange={(e) => onConfigChange({
                ...config,
                lineWeight: parseFloat(e.target.value)
              })}
              inputProps={{ step: 0.05, min: 0.1, max: 2.0 }}
              style={{ marginBottom: 16 }}
            />

            <TextField
              label="Precision (decimal places)"
              type="number"
              size="small"
              fullWidth
              value={Number.isFinite(config.precision) ? config.precision : ''}
              onChange={(e) => onConfigChange({
                ...config,
                precision: parseFloat(e.target.value)
              })}
              inputProps={{ min: 1, max: 6 }}
              style={{ marginBottom: 16 }}
            />

            <FormControl fullWidth size="small" style={{ marginBottom: 16 }}>
              <InputLabel>Include Metadata</InputLabel>
              <Select
                value={config.includeMetadata ? 'true' : 'false'}
                label="Include Metadata"
                onChange={(e) => onConfigChange({
                  ...config,
                  includeMetadata: e.target.value === 'true'
                })}
              >
                <MenuItem value="true">Yes</MenuItem>
                <MenuItem value="false">No</MenuItem>
              </Select>
            </FormControl>
          </div>

          <Alert severity="info" style={{ marginBottom: 16 }}>
            A section cannot establish cut type or depth. The SVG contains blue guides only.
          </Alert>

          <div style={{ display: 'flex', gap: 8 }}>
            <Button
              variant="outlined"
              onClick={resetToDefaults}
              size="small"
            >
              Reset Defaults
            </Button>
            <Button
              variant="contained"
              onClick={() => setShowAdvanced(false)}
              size="small"
            >
              Close
            </Button>
          </div>
        </Paper>
      )}
    </Paper>
  );
};

export default ExportPanel;
